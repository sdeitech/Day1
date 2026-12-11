using System.Globalization;
using System.Text.Json;

namespace SimpleAgent.Agent.Tools;

/// <summary>
/// Live weather from Open-Meteo (https://open-meteo.com): free for non-commercial use, no API key.
///
///   1. Geocoding API: place name -> coordinates   (geocoding-api.open-meteo.com/v1/search)
///   2. Forecast API:  coordinates -> current conditions + daily forecast   (api.open-meteo.com/v1/forecast)
///
/// Every failure (unknown place, timeout, outage, bad data) comes back as a clear tool error, so the
/// agent explains it instead of inventing weather.
/// </summary>
public sealed class WeatherTool(IHttpClientFactory httpClientFactory, ILogger<WeatherTool> logger) : IAgentTool
{
    /// <summary>Name of the HttpClient registered in Program.cs (timeout, user agent).</summary>
    public const string HttpClientName = "open-meteo";

    private const string GeocodingUrl = "https://geocoding-api.open-meteo.com/v1/search";
    private const string ForecastUrl = "https://api.open-meteo.com/v1/forecast";
    private const int DefaultDays = 3;

    public string Name => "get_weather";

    public string Description =>
        "Get live weather for a place: current conditions (temperature, feels-like, humidity, wind, precipitation) " +
        "and a daily forecast. Use this whenever the user asks about weather, temperature, rain or forecast. " +
        "Pass the place name; add the state or country after a comma if the name is ambiguous (e.g. 'Springfield, Illinois').";

    public JsonElement ParametersSchema { get; } = ToolInput.Schema(
        new()
        {
            ["location"] = new { type = "string", description = "Place name, optionally followed by state/country, e.g. 'Nainital' or 'Paris, France'" },
            ["days"] = new { type = "integer", minimum = 1, maximum = 7, description = "Number of forecast days including today (default 3)" },
        },
        "location");

    public async Task<ToolOutcome> ExecuteAsync(IReadOnlyDictionary<string, JsonElement> input, ToolContext context, CancellationToken cancellationToken)
    {
        // ---- Validate arguments (guardrail: never trust model-generated input) ----
        var location = ToolInput.GetString(input, "location", 100, out var error);
        if (location is null) return ToolOutcome.Fail(error!);

        int days = DefaultDays;
        if (input.ContainsKey("days"))
        {
            var d = ToolInput.GetInt(input, "days", 1, 7, out error);
            if (d is null) return ToolOutcome.Fail(error!);
            days = d.Value;
        }

        // "Springfield, Illinois, US" -> search "Springfield", prefer results matching "Illinois"/"US".
        var parts = location.Split(',', StringSplitOptions.TrimEntries);
        var placeName = parts[0];
        var qualifiers = parts.Skip(1).Where(p => p.Length > 0).ToArray();
        if (placeName.Length < 2) return ToolOutcome.Fail("'location' must be at least 2 characters.");

        var http = httpClientFactory.CreateClient(HttpClientName);
        try
        {
            // ---- 1. Geocode ----
            var geoUrl = $"{GeocodingUrl}?name={Uri.EscapeDataString(placeName)}&count=10&language=en&format=json";
            using var geo = await GetJsonAsync(http, geoUrl, cancellationToken);
            if (!geo.RootElement.TryGetProperty("results", out var results) || results.GetArrayLength() == 0)
                return ToolOutcome.Fail($"Couldn't find a place called '{location}'. Ask the user for a nearby town or to add the state/country.");

            var place = PickBestMatch(results, qualifiers);
            var lat = place.GetProperty("latitude").GetDouble();
            var lon = place.GetProperty("longitude").GetDouble();

            // ---- 2. Forecast ----
            const string fields =
                "&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m" +
                "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max";
            // Invariant culture so coordinates always use '.' (e.g. on machines set to de-DE or fr-FR).
            var forecastUrl = string.Create(CultureInfo.InvariantCulture,
                $"{ForecastUrl}?latitude={lat}&longitude={lon}{fields}&timezone=auto&forecast_days={days}");
            using var forecast = await GetJsonAsync(http, forecastUrl, cancellationToken);
            var root = forecast.RootElement;

            var current = root.GetProperty("current");
            var daily = root.GetProperty("daily");
            var dates = daily.GetProperty("time");

            var payload = new
            {
                location = new
                {
                    name = Str(place, "name"),
                    region = Str(place, "admin1"),
                    country = Str(place, "country"),
                    latitude = lat,
                    longitude = lon,
                },
                current = new
                {
                    local_time = Str(current, "time"),
                    conditions = Describe(Num(current, "weather_code")),
                    temperature_c = Num(current, "temperature_2m"),
                    feels_like_c = Num(current, "apparent_temperature"),
                    humidity_percent = Num(current, "relative_humidity_2m"),
                    precipitation_mm = Num(current, "precipitation"),
                    wind_kmh = Num(current, "wind_speed_10m"),
                },
                forecast = Enumerable.Range(0, dates.GetArrayLength()).Select(i => new
                {
                    date = dates[i].GetString(),
                    conditions = Describe(At(daily, "weather_code", i)),
                    min_c = At(daily, "temperature_2m_min", i),
                    max_c = At(daily, "temperature_2m_max", i),
                    chance_of_precipitation_percent = At(daily, "precipitation_probability_max", i),
                }).ToList(),
                source = "Open-Meteo",
            };

            return ToolOutcome.Ok(payload);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;   // the user's request was cancelled; not a weather-service problem
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or KeyNotFoundException or InvalidOperationException)
        {
            logger.LogWarning(ex, "Weather lookup failed for {Location}", location);
            return ToolOutcome.Fail("The weather service (Open-Meteo) isn't responding right now. Suggest trying again in a minute.");
        }
    }

    private static async Task<JsonDocument> GetJsonAsync(HttpClient http, string url, CancellationToken ct)
    {
        using var response = await http.GetAsync(url, ct);
        response.EnsureSuccessStatusCode();
        await using var stream = await response.Content.ReadAsStreamAsync(ct);
        return await JsonDocument.ParseAsync(stream, cancellationToken: ct);
    }

    /// <summary>First result whose country/region/country code matches every qualifier; else the top result.</summary>
    private static JsonElement PickBestMatch(JsonElement results, string[] qualifiers)
    {
        if (qualifiers.Length > 0)
        {
            foreach (var r in results.EnumerateArray())
            {
                var fields = new[] { Str(r, "country"), Str(r, "country_code"), Str(r, "admin1"), Str(r, "admin2") };
                if (qualifiers.All(q => fields.Any(f => f is not null && f.Contains(q, StringComparison.OrdinalIgnoreCase))))
                    return r;
            }
        }
        return results[0];
    }

    private static string? Str(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static double? Num(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : null;

    private static double? At(JsonElement e, string name, int i) =>
        e.TryGetProperty(name, out var arr) && arr.ValueKind == JsonValueKind.Array && i < arr.GetArrayLength()
            && arr[i].ValueKind == JsonValueKind.Number ? arr[i].GetDouble() : null;

    /// <summary>WMO weather interpretation codes, as documented by Open-Meteo.</summary>
    public static string Describe(double? code) => (int?)code switch
    {
        null => "Unknown",
        0 => "Clear sky",
        1 => "Mainly clear",
        2 => "Partly cloudy",
        3 => "Overcast",
        45 => "Fog",
        48 => "Freezing fog",
        51 => "Light drizzle",
        53 => "Moderate drizzle",
        55 => "Dense drizzle",
        56 or 57 => "Freezing drizzle",
        61 => "Light rain",
        63 => "Moderate rain",
        65 => "Heavy rain",
        66 or 67 => "Freezing rain",
        71 => "Light snow",
        73 => "Moderate snow",
        75 => "Heavy snow",
        77 => "Snow grains",
        80 => "Light rain showers",
        81 => "Moderate rain showers",
        82 => "Violent rain showers",
        85 => "Light snow showers",
        86 => "Heavy snow showers",
        95 => "Thunderstorm",
        96 or 99 => "Thunderstorm with hail",
        var c => $"Unknown (code {c})",
    };
}
