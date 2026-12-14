namespace TravelAgent.Api.Models;

/// <summary>What kind of weather the traveller is looking for.</summary>
public enum WeatherPreference
{
    Any,    // just pleasant, nothing extreme
    Warm,   // sunny and warm
    Beach,  // beach destination, warm and dry
    Mild,   // spring-like
    Cool,   // cool hill-station weather
    Snow    // snow / below-freezing nights
}

/// <summary>Structured request coming from the search form (or from the AI agent's tool call).</summary>
public record TripRequest
{
    public string OriginCode { get; init; } = "DEL";
    public DateOnly DepartureDate { get; init; }
    public DateOnly ReturnDate { get; init; }
    public int Travelers { get; init; } = 2;

    /// <summary>Total trip budget for all travellers, in INR (flights + hotel + daily spend).</summary>
    public decimal TotalBudget { get; init; } = 100_000;

    public WeatherPreference Weather { get; init; } = WeatherPreference.Any;

    /// <summary>Optional preferred daytime temperature range (°C). Overrides the preference's default range.</summary>
    public double? MinTempC { get; init; }
    public double? MaxTempC { get; init; }

    public bool IncludeInternational { get; init; } = true;
    public int MaxResults { get; init; } = 5;
}

public record Origin(string Code, string City, double Latitude, double Longitude);

public record Destination(
    string Code,                 // IATA airport code, also used as the id
    string City,
    string Country,
    bool IsDomestic,
    double Latitude,
    double Longitude,
    string[] Tags,               // beach, mountains, heritage, snow, nightlife, nature, city, adventure
    double[] AvgHighC,           // 12 monthly values, Jan..Dec (approximate climate averages)
    double[] AvgLowC,            // 12 monthly values
    int[] RainyDays,             // 12 monthly values
    decimal DailyCostPerPerson,  // INR, food + local transport + sightseeing
    double HotelPriceIndex,      // 1.0 = typical Indian city
    string Description);

public record WeatherSummary(
    string Source,               // "Live forecast" or "Climate average"
    double AvgHighC,
    double AvgLowC,
    double RainRisk,             // 0..1 — chance of rain on a given day
    string Conditions);

public record FlightOption(
    string Airline,
    string FlightNumber,
    string From,
    string To,
    DateTime Departure,
    DateTime Arrival,
    int DurationMinutes,
    int Stops,
    string? Via,
    decimal PricePerPerson,
    string Cabin,
    string? Tag);

public record HotelOption(
    string Id,
    string Name,
    string Area,
    int Stars,
    double Rating,               // out of 5
    decimal PricePerNight,       // per room
    int Nights,
    int Rooms,
    decimal TotalPrice,
    string[] Amenities,
    string? Tag);

public record CostBreakdown(
    decimal Flights,
    decimal Hotel,
    decimal DailyExpenses,
    decimal Total,
    decimal Budget,
    decimal Remaining);

public record ScoreBreakdown(double Weather, double Budget, double Value, double Total);

public record DestinationRecommendation(
    string Code,
    string City,
    string Country,
    bool IsDomestic,
    string[] Tags,
    string Description,
    ScoreBreakdown Score,
    WeatherSummary Weather,
    CostBreakdown Cost,
    bool WithinBudget,
    string[] Reasons,
    IReadOnlyList<FlightOption> OutboundFlights,
    IReadOnlyList<FlightOption> ReturnFlights,
    IReadOnlyList<HotelOption> Hotels);

public record RecommendationResponse(
    TripRequest Request,
    int Nights,
    IReadOnlyList<DestinationRecommendation> Recommendations,
    string Note);

// ---------- Agent chat ----------

public record ChatMessage(string Role, string Content);   // role: "user" | "assistant"

public record ChatRequest(List<ChatMessage> Messages);

public record ChatResponse(
    string Reply,
    IReadOnlyList<string> ToolsUsed,
    RecommendationResponse? Recommendations,
    bool AiEnabled);
