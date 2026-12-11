using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Logging.Abstractions;
using SimpleAgent.Agent.Tools;

namespace SimpleAgent.Tests.Tools;

public class WeatherToolTests
{
    private static readonly ToolContext Ctx = new("c1");
    private readonly FakeOpenMeteo _api = new();

    private WeatherTool Create() => new(new FakeHttpClientFactory(_api), NullLogger<WeatherTool>.Instance);

    private Task<ToolOutcome> Ask(object input) => Create().ExecuteAsync(Input.Of(input), Ctx, default);

    private static Dictionary<string, string?> Query(Uri uri) =>
        QueryHelpers.ParseQuery(uri.Query).ToDictionary(kv => kv.Key, kv => (string?)kv.Value.ToString());

    // ===================== Definition =====================

    [Fact]
    public void Definition_requires_location_and_allows_optional_days()
    {
        var tool = Create();

        Assert.Equal("get_weather", tool.Name);
        var schema = tool.ParametersSchema;
        Assert.Equal("object", schema.GetProperty("type").GetString());
        Assert.True(schema.GetProperty("properties").TryGetProperty("location", out _));
        Assert.True(schema.GetProperty("properties").TryGetProperty("days", out _));
        Assert.Equal(["location"], schema.GetProperty("required").EnumerateArray().Select(e => e.GetString()));
    }

    // ===================== Positive =====================

    [Fact]
    public async Task Returns_current_weather_and_forecast_for_a_place()
    {
        var result = await Ask(new { location = "Nainital" });

        Assert.False(result.IsError);
        using var json = JsonDocument.Parse(result.Content);
        var root = json.RootElement;

        Assert.Equal("Nainital", root.GetProperty("location").GetProperty("name").GetString());
        Assert.Equal("Uttarakhand", root.GetProperty("location").GetProperty("region").GetString());
        Assert.Equal("India", root.GetProperty("location").GetProperty("country").GetString());

        var current = root.GetProperty("current");
        Assert.Equal(8.1, current.GetProperty("temperature_c").GetDouble());
        Assert.Equal(7.2, current.GetProperty("feels_like_c").GetDouble());
        Assert.Equal(95, current.GetProperty("humidity_percent").GetDouble());
        Assert.Equal(1.5, current.GetProperty("wind_kmh").GetDouble());
        Assert.Equal("Moderate drizzle", current.GetProperty("conditions").GetString());

        var forecast = root.GetProperty("forecast");
        Assert.Equal(3, forecast.GetArrayLength());
        Assert.Equal("2026-12-13", forecast[2].GetProperty("date").GetString());
        Assert.Equal("Fog", forecast[2].GetProperty("conditions").GetString());
        Assert.Equal(-3.4, forecast[2].GetProperty("min_c").GetDouble());
        Assert.Equal(100, forecast[0].GetProperty("chance_of_precipitation_percent").GetDouble());
        Assert.Equal("Open-Meteo", root.GetProperty("source").GetString());
    }

    [Fact]
    public async Task Calls_geocoding_then_forecast_with_resolved_coordinates()
    {
        await Ask(new { location = "Nainital" });

        Assert.Equal(2, _api.Requests.Count);
        Assert.Equal("geocoding-api.open-meteo.com", _api.Requests[0].Host);
        Assert.Equal("Nainital", Query(_api.Requests[0])["name"]);

        var forecast = Query(_api.Requests[1]);
        Assert.Equal("api.open-meteo.com", _api.Requests[1].Host);
        Assert.Equal("29.39743", forecast["latitude"]);     // invariant culture: '.' not ','
        Assert.Equal("79.44686", forecast["longitude"]);
        Assert.Equal("3", forecast["forecast_days"]);
        Assert.Equal("auto", forecast["timezone"]);
        Assert.Contains("temperature_2m", forecast["current"]);
    }

    [Fact]
    public async Task Requests_the_number_of_days_asked_for()
    {
        await Ask(new { location = "Nainital", days = 7 });

        Assert.Equal("7", Query(_api.Requests[1])["forecast_days"]);
    }

    [Fact]
    public async Task Searches_by_name_and_uses_qualifier_to_pick_the_right_place()
    {
        _api.GeocodingResults = """
            [{"name":"Springfield","latitude":39.80,"longitude":-89.64,"country":"United States","country_code":"US","admin1":"Illinois"},
             {"name":"Springfield","latitude":37.21,"longitude":-93.29,"country":"United States","country_code":"US","admin1":"Missouri"}]
            """;

        await Ask(new { location = "Springfield, Missouri" });

        Assert.Equal("Springfield", Query(_api.Requests[0])["name"]);   // qualifier not sent to the search
        Assert.Equal("37.21", Query(_api.Requests[1])["latitude"]);
    }

    [Fact]
    public async Task Falls_back_to_top_result_when_qualifier_matches_nothing()
    {
        var result = await Ask(new { location = "Nainital, Atlantis" });

        Assert.False(result.IsError);
        Assert.Equal("29.39743", Query(_api.Requests[1])["latitude"]);
    }

    [Fact]
    public async Task Place_names_are_url_encoded()
    {
        await Ask(new { location = "São Paulo & Co" });

        Assert.Contains("name=S%C3%A3o%20Paulo%20%26%20Co", _api.Requests[0].AbsoluteUri);
    }

    [Theory]
    [InlineData(0, "Clear sky")]
    [InlineData(3, "Overcast")]
    [InlineData(63, "Moderate rain")]
    [InlineData(75, "Heavy snow")]
    [InlineData(95, "Thunderstorm")]
    [InlineData(99, "Thunderstorm with hail")]
    [InlineData(42, "Unknown (code 42)")]
    [InlineData(null, "Unknown")]
    public void Describes_weather_codes(int? code, string expected)
    {
        Assert.Equal(expected, WeatherTool.Describe(code));
    }

    // ===================== Negative =====================

    [Fact]
    public async Task Rejects_missing_location_without_calling_the_api()
    {
        var result = await Create().ExecuteAsync(Input.Empty, Ctx, default);

        Assert.True(result.IsError);
        Assert.Contains("'location' is required", result.Content);
        Assert.Empty(_api.Requests);
    }

    [Theory]
    [InlineData("x")]          // too short for the geocoder
    [InlineData(", India")]    // no place name before the comma
    public async Task Rejects_too_short_place_names(string location)
    {
        var result = await Ask(new { location });

        Assert.True(result.IsError);
        Assert.Empty(_api.Requests);
    }

    [Fact]
    public async Task Rejects_overlong_location()
    {
        var result = await Ask(new { location = new string('x', 101) });

        Assert.True(result.IsError);
        Assert.Contains("at most 100", result.Content);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(8)]
    public async Task Rejects_days_out_of_range(int days)
    {
        var result = await Ask(new { location = "Nainital", days });

        Assert.True(result.IsError);
        Assert.Contains("between 1 and 7", result.Content);
        Assert.Empty(_api.Requests);
    }

    [Fact]
    public async Task Unknown_place_gives_clear_error_and_skips_forecast()
    {
        _api.GeocodingResults = null;

        var result = await Ask(new { location = "Qwxzzplorf" });

        Assert.True(result.IsError);
        Assert.Contains("Couldn't find a place called 'Qwxzzplorf'", result.Content);
        Assert.Single(_api.Requests);
    }

    [Theory]
    [InlineData(HttpStatusCode.InternalServerError)]
    [InlineData(HttpStatusCode.ServiceUnavailable)]
    [InlineData(HttpStatusCode.TooManyRequests)]
    public async Task Weather_service_error_status_gives_unavailable_error(HttpStatusCode status)
    {
        _api.Override = _ => new HttpResponseMessage(status);

        var result = await Ask(new { location = "Nainital" });

        Assert.True(result.IsError);
        Assert.Contains("isn't responding", result.Content);
    }

    [Fact]
    public async Task Timeout_gives_unavailable_error()
    {
        _api.Override = _ => throw new TaskCanceledException("timeout");

        var result = await Ask(new { location = "Nainital" });

        Assert.True(result.IsError);
        Assert.Contains("isn't responding", result.Content);
    }

    [Fact]
    public async Task Network_failure_gives_unavailable_error()
    {
        _api.Override = _ => throw new HttpRequestException("DNS failure");

        var result = await Ask(new { location = "Nainital" });

        Assert.True(result.IsError);
        Assert.Contains("isn't responding", result.Content);
    }

    [Theory]
    [InlineData("not json at all")]
    [InlineData("""{"latitude":1}""")]   // valid JSON but missing "current"/"daily"
    public async Task Malformed_forecast_data_gives_unavailable_error(string forecastJson)
    {
        _api.ForecastJson = forecastJson;

        var result = await Ask(new { location = "Nainital" });

        Assert.True(result.IsError);
        Assert.Contains("isn't responding", result.Content);
    }

    [Fact]
    public async Task User_cancellation_is_not_swallowed()
    {
        using var cts = new CancellationTokenSource();
        _api.Override = _ => { cts.Cancel(); throw new TaskCanceledException(); };

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            Create().ExecuteAsync(Input.Of(new { location = "Nainital" }), Ctx, cts.Token));
    }
}

public class DateTimeToolTests
{
    [Fact]
    public async Task Returns_current_time_from_clock()
    {
        var tool = new DateTimeTool(new FixedClock());

        var result = await tool.ExecuteAsync(Input.Empty, new ToolContext("c1"), default);

        Assert.False(result.IsError);
        using var json = JsonDocument.Parse(result.Content);
        Assert.Equal("2026-12-11T10:00:00+00:00", json.RootElement.GetProperty("iso").GetString());
        Assert.Equal("Friday", json.RootElement.GetProperty("day_of_week").GetString());
    }
}
