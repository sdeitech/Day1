using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using TravelAgent.Api.Data;
using TravelAgent.Api.Models;
using TravelAgent.Api.Services.Providers;

namespace TravelAgent.Api.Services.Agent;

/// <summary>
/// The tools the AI agent can call. Each tool is a thin wrapper over the same services the
/// search form uses, so the agent never invents prices or weather — it looks them up.
/// </summary>
public class AgentTools(
    IRecommendationEngine engine,
    IWeatherService weather,
    IFlightProvider flights,
    IHotelProvider hotels)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() },
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    public static JsonArray Definitions()
    {
        var origins = new JsonArray(DestinationCatalog.Origins.Select(o => (JsonNode)JsonValue.Create(o.Code)!).ToArray());
        return new JsonArray(
            Tool("recommend_destinations",
                "Rank destinations for a trip by weather/temperature fit and total budget (flights + hotel + daily spend). " +
                "Returns the top matches with weather, cost breakdown, best flight and recommended hotel. " +
                "Use this whenever the user hasn't fixed a destination.",
                new JsonObject
                {
                    ["origin"] = new JsonObject { ["type"] = "string", ["enum"] = origins, ["description"] = "Departure airport code" },
                    ["departure_date"] = Date("Departure date"),
                    ["return_date"] = Date("Return date"),
                    ["travelers"] = new JsonObject { ["type"] = "integer", ["minimum"] = 1, ["maximum"] = 9 },
                    ["total_budget_inr"] = new JsonObject { ["type"] = "number", ["description"] = "Total budget for everyone in INR" },
                    ["weather_preference"] = new JsonObject
                    {
                        ["type"] = "string",
                        ["enum"] = new JsonArray("any", "warm", "beach", "mild", "cool", "snow")
                    },
                    ["min_temp_c"] = new JsonObject { ["type"] = "number", ["description"] = "Optional preferred minimum daytime temperature" },
                    ["max_temp_c"] = new JsonObject { ["type"] = "number", ["description"] = "Optional preferred maximum daytime temperature" },
                    ["include_international"] = new JsonObject { ["type"] = "boolean" },
                    ["max_results"] = new JsonObject { ["type"] = "integer", ["minimum"] = 1, ["maximum"] = 8 }
                },
                ["departure_date", "return_date", "total_budget_inr"]),

            Tool("get_weather",
                "Expected weather at a destination for given dates (live forecast if within 16 days, else climate averages).",
                new JsonObject
                {
                    ["destination"] = new JsonObject { ["type"] = "string", ["description"] = "Destination airport code or city name" },
                    ["start_date"] = Date("First day"),
                    ["end_date"] = Date("Last day")
                },
                ["destination", "start_date", "end_date"]),

            Tool("search_flights",
                "One-way flight options between two airports on a date, sorted by best value. Call twice for a round trip.",
                new JsonObject
                {
                    ["from"] = new JsonObject { ["type"] = "string", ["description"] = "Airport code or city" },
                    ["to"] = new JsonObject { ["type"] = "string", ["description"] = "Airport code or city" },
                    ["date"] = Date("Travel date"),
                    ["travelers"] = new JsonObject { ["type"] = "integer", ["minimum"] = 1, ["maximum"] = 9 }
                },
                ["from", "to", "date"]),

            Tool("search_hotels",
                "Hotel options at a destination for the stay dates, from budget to luxury.",
                new JsonObject
                {
                    ["destination"] = new JsonObject { ["type"] = "string", ["description"] = "Destination airport code or city" },
                    ["check_in"] = Date("Check-in date"),
                    ["check_out"] = Date("Check-out date"),
                    ["guests"] = new JsonObject { ["type"] = "integer", ["minimum"] = 1, ["maximum"] = 9 },
                    ["max_price_per_night"] = new JsonObject { ["type"] = "number", ["description"] = "Optional cap per room per night, INR" }
                },
                ["destination", "check_in", "check_out"]));
    }

    public record ToolResult(string Content, bool IsError, RecommendationResponse? Recommendations = null);

    public async Task<ToolResult> ExecuteAsync(string name, JsonObject input, CancellationToken ct)
    {
        try
        {
            switch (name)
            {
                case "recommend_destinations":
                {
                    var request = new TripRequest
                    {
                        OriginCode = Str(input, "origin") ?? "DEL",
                        DepartureDate = DateArg(input, "departure_date"),
                        ReturnDate = DateArg(input, "return_date"),
                        Travelers = Int(input, "travelers") ?? 2,
                        TotalBudget = (decimal)(Num(input, "total_budget_inr") ?? 100_000),
                        Weather = Enum.TryParse<WeatherPreference>(Str(input, "weather_preference"), true, out var w) ? w : WeatherPreference.Any,
                        MinTempC = Num(input, "min_temp_c"),
                        MaxTempC = Num(input, "max_temp_c"),
                        IncludeInternational = Bool(input, "include_international") ?? true,
                        MaxResults = Int(input, "max_results") ?? 5
                    };
                    var result = await engine.RecommendAsync(request, ct);

                    // Compact view for the model (the UI gets the full object separately).
                    var compact = result.Recommendations.Select(r => new
                    {
                        r.Code, r.City, r.Country, score = r.Score.Total, r.Weather,
                        cost = r.Cost, r.WithinBudget,
                        bestOutbound = r.OutboundFlights.FirstOrDefault(),
                        bestReturn = r.ReturnFlights.FirstOrDefault(),
                        recommendedHotel = r.Hotels.FirstOrDefault(),
                        r.Reasons
                    });
                    var payload = JsonSerializer.Serialize(new { normalizedRequest = result.Request, result.Nights, results = compact, result.Note }, Json);
                    return new ToolResult(payload, false, result);
                }

                case "get_weather":
                {
                    var d = DestinationCatalog.FindDestination(Str(input, "destination") ?? "");
                    if (d is null) return Error($"Unknown destination '{Str(input, "destination")}'. Supported: {SupportedList()}");
                    var wx = await weather.GetTripWeatherAsync(d, DateArg(input, "start_date"), DateArg(input, "end_date"), ct);
                    return new ToolResult(JsonSerializer.Serialize(new { destination = d.City, weather = wx }, Json), false);
                }

                case "search_flights":
                {
                    var from = DestinationCatalog.FindAirport(Str(input, "from") ?? "");
                    var to = DestinationCatalog.FindAirport(Str(input, "to") ?? "");
                    if (from is null || to is null) return Error($"Unknown airport. Supported: {SupportedList()}");
                    var list = await flights.SearchAsync(from.Value.Code, to.Value.Code, DateArg(input, "date"), Int(input, "travelers") ?? 1, ct);
                    return new ToolResult(JsonSerializer.Serialize(new { flights = list.Take(5), note = "Sample fares per person, INR" }, Json), false);
                }

                case "search_hotels":
                {
                    var d = DestinationCatalog.FindDestination(Str(input, "destination") ?? "");
                    if (d is null) return Error($"Unknown destination. Supported: {SupportedList()}");
                    var list = await hotels.SearchAsync(d.Code, DateArg(input, "check_in"), DateArg(input, "check_out"), Int(input, "guests") ?? 2, ct);
                    var cap = Num(input, "max_price_per_night");
                    var filtered = cap is null ? list : list.Where(h => h.PricePerNight <= (decimal)cap.Value).ToList();
                    return new ToolResult(JsonSerializer.Serialize(new { hotels = filtered, note = "Sample prices per room per night, INR" }, Json), false);
                }

                default:
                    return Error($"Unknown tool '{name}'");
            }
        }
        catch (Exception ex) when (ex is FormatException or ArgumentException or InvalidOperationException)
        {
            return Error(ex.Message);
        }
    }

    public static string SupportedList() =>
        string.Join(", ", DestinationCatalog.Destinations.Select(d => $"{d.Code} ({d.City})"));

    // ---------- helpers ----------

    private static ToolResult Error(string message) => new(JsonSerializer.Serialize(new { error = message }), true);

    private static JsonObject Tool(string name, string description, JsonObject properties, string[] required) => new()
    {
        ["name"] = name,
        ["description"] = description,
        ["input_schema"] = new JsonObject
        {
            ["type"] = "object",
            ["properties"] = properties,
            ["required"] = new JsonArray(required.Select(r => (JsonNode)JsonValue.Create(r)!).ToArray())
        }
    };

    private static JsonObject Date(string description) =>
        new() { ["type"] = "string", ["format"] = "date", ["description"] = description + " (YYYY-MM-DD)" };

    private static string? Str(JsonObject o, string key) =>
        o.TryGetPropertyValue(key, out var n) && n is JsonValue v && v.TryGetValue(out string? s) ? s : null;

    private static double? Num(JsonObject o, string key)
    {
        if (!o.TryGetPropertyValue(key, out var n) || n is not JsonValue v) return null;
        if (v.TryGetValue(out double d)) return d;
        if (v.TryGetValue(out string? s) && double.TryParse(s, NumberStyles.Any, CultureInfo.InvariantCulture, out d)) return d;
        return null;
    }

    private static int? Int(JsonObject o, string key) => Num(o, key) is double d ? (int)Math.Round(d) : null;

    private static bool? Bool(JsonObject o, string key) =>
        o.TryGetPropertyValue(key, out var n) && n is JsonValue v && v.TryGetValue(out bool b) ? b : null;

    private static DateOnly DateArg(JsonObject o, string key)
    {
        var s = Str(o, key);
        return DateOnly.TryParse(s, CultureInfo.InvariantCulture, out var d)
            ? d
            : throw new FormatException($"'{key}' must be a date in YYYY-MM-DD format.");
    }
}
