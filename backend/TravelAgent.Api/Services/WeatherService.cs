using System.Globalization;
using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;
using TravelAgent.Api.Models;

namespace TravelAgent.Api.Services;

public interface IWeatherService
{
    Task<WeatherSummary> GetTripWeatherAsync(Destination destination, DateOnly start, DateOnly end, CancellationToken ct = default);
}

/// <summary>
/// Uses the free Open-Meteo forecast API (no key needed) when the trip falls inside the
/// 16-day forecast window; otherwise falls back to the destination's monthly climate averages.
/// </summary>
public class WeatherService(HttpClient http, IMemoryCache cache, ILogger<WeatherService> logger) : IWeatherService
{
    private const int ForecastDays = 16;

    public async Task<WeatherSummary> GetTripWeatherAsync(Destination destination, DateOnly start, DateOnly end, CancellationToken ct = default)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var lastForecastDay = today.AddDays(ForecastDays - 1);

        if (start >= today && start <= lastForecastDay)
        {
            var forecastEnd = end <= lastForecastDay ? end : lastForecastDay;
            var live = await TryGetForecastAsync(destination, start, forecastEnd, ct);
            if (live is not null) return live;
        }

        return GetClimateAverage(destination, start, end);
    }

    public static WeatherSummary GetClimateAverage(Destination d, DateOnly start, DateOnly end)
    {
        // Weight each month by the number of trip days that fall in it.
        double high = 0, low = 0, rain = 0;
        int days = 0;
        for (var day = start; day <= end; day = day.AddDays(1))
        {
            var m = day.Month - 1;
            high += d.AvgHighC[m];
            low += d.AvgLowC[m];
            rain += d.RainyDays[m] / 30.0;
            days++;
        }
        if (days == 0)
        {
            var m = start.Month - 1;
            return Build("Climate average", d.AvgHighC[m], d.AvgLowC[m], d.RainyDays[m] / 30.0);
        }
        return Build("Climate average", high / days, low / days, rain / days);
    }

    private async Task<WeatherSummary?> TryGetForecastAsync(Destination d, DateOnly start, DateOnly end, CancellationToken ct)
    {
        var key = $"wx:{d.Code}:{start:yyyy-MM-dd}:{end:yyyy-MM-dd}";
        if (cache.TryGetValue(key, out WeatherSummary? cached)) return cached;

        var url = string.Create(CultureInfo.InvariantCulture,
            $"https://api.open-meteo.com/v1/forecast?latitude={d.Latitude}&longitude={d.Longitude}" +
            $"&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto" +
            $"&start_date={start:yyyy-MM-dd}&end_date={end:yyyy-MM-dd}");
        try
        {
            using var resp = await http.GetAsync(url, ct);
            if (!resp.IsSuccessStatusCode) return null;

            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync(ct));
            var daily = doc.RootElement.GetProperty("daily");
            var highs = ReadNumbers(daily, "temperature_2m_max");
            var lows = ReadNumbers(daily, "temperature_2m_min");
            var rain = ReadNumbers(daily, "precipitation_probability_max");
            if (highs.Count == 0 || lows.Count == 0) return null;

            var summary = Build("Live forecast (Open-Meteo)", highs.Average(), lows.Average(),
                rain.Count > 0 ? rain.Average() / 100.0 : 0.2);
            cache.Set(key, summary, TimeSpan.FromHours(3));
            return summary;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or KeyNotFoundException)
        {
            logger.LogWarning("Forecast unavailable for {City}: {Message}. Using climate averages.", d.City, ex.Message);
            return null;
        }
    }

    private static List<double> ReadNumbers(JsonElement daily, string name)
    {
        var list = new List<double>();
        if (daily.TryGetProperty(name, out var arr) && arr.ValueKind == JsonValueKind.Array)
            foreach (var v in arr.EnumerateArray())
                if (v.ValueKind == JsonValueKind.Number) list.Add(v.GetDouble());
        return list;
    }

    private static WeatherSummary Build(string source, double high, double low, double rainRisk) =>
        new(source, Math.Round(high, 1), Math.Round(low, 1), Math.Round(Math.Clamp(rainRisk, 0, 1), 2),
            Describe(high, low, rainRisk));

    private static string Describe(double high, double low, double rainRisk)
    {
        string temp = high switch
        {
            >= 36 => "Very hot",
            >= 30 => "Hot",
            >= 25 => "Warm",
            >= 18 => "Pleasant",
            >= 10 => "Cool",
            _ => "Cold"
        };
        if (low <= 0) temp += low <= -8 ? ", freezing nights (snow likely)" : ", sub-zero nights";
        string sky = rainRisk switch
        {
            >= 0.6 => "frequent rain",
            >= 0.35 => "some showers",
            >= 0.15 => "mostly dry",
            _ => "dry and sunny"
        };
        return $"{temp}, {sky}";
    }
}
