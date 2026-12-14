using System.Globalization;
using TravelAgent.Api.Data;
using TravelAgent.Api.Models;
using TravelAgent.Api.Services.Providers;

namespace TravelAgent.Api.Services;

public interface IRecommendationEngine
{
    Task<RecommendationResponse> RecommendAsync(TripRequest request, CancellationToken ct = default);
    TripRequest Normalize(TripRequest request);
}

/// <summary>
/// The "smart" part: scores every destination on weather fit (50), budget fit (40) and value (10),
/// using weather + flight + hotel data, and returns the best matches with reasons.
/// </summary>
public class RecommendationEngine(IWeatherService weather, IFlightProvider flights, IHotelProvider hotels) : IRecommendationEngine
{
    private static readonly CultureInfo India = CultureInfo.GetCultureInfo("en-IN");

    public TripRequest Normalize(TripRequest r)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var dep = r.DepartureDate < today ? today.AddDays(30) : r.DepartureDate;
        var ret = r.ReturnDate <= dep ? dep.AddDays(5) : r.ReturnDate;
        if (ret.DayNumber - dep.DayNumber > 30) ret = dep.AddDays(30);

        var origin = DestinationCatalog.FindOrigin(r.OriginCode)?.Code ?? "DEL";
        double? min = r.MinTempC, max = r.MaxTempC;
        if (min is not null && max is not null && min > max) (min, max) = (max, min);

        return r with
        {
            OriginCode = origin,
            DepartureDate = dep,
            ReturnDate = ret,
            Travelers = Math.Clamp(r.Travelers, 1, 9),
            TotalBudget = r.TotalBudget <= 0 ? 100_000 : r.TotalBudget,
            MinTempC = min,
            MaxTempC = max,
            MaxResults = Math.Clamp(r.MaxResults, 1, 10)
        };
    }

    public async Task<RecommendationResponse> RecommendAsync(TripRequest request, CancellationToken ct = default)
    {
        var req = Normalize(request);
        var nights = req.ReturnDate.DayNumber - req.DepartureDate.DayNumber;

        var candidates = DestinationCatalog.Destinations
            .Where(d => d.Code != req.OriginCode)
            .Where(d => req.IncludeInternational || d.IsDomestic)
            .Where(d => req.Weather != WeatherPreference.Beach || d.Tags.Contains("beach"))
            .Where(d => req.Weather != WeatherPreference.Snow || d.Tags.Contains("snow"))
            .ToList();

        var evaluated = await Task.WhenAll(candidates.Select(d => EvaluateAsync(d, req, nights, ct)));

        var top = evaluated
            .Where(r => r is not null)
            .Select(r => r!)
            .OrderByDescending(r => r.Score.Total)
            .Take(req.MaxResults)
            .ToList();

        return new RecommendationResponse(req, nights, top,
            "Flight and hotel prices are sample estimates from mock providers. Live search & booking will be plugged in later.");
    }

    private async Task<DestinationRecommendation?> EvaluateAsync(Destination d, TripRequest req, int nights, CancellationToken ct)
    {
        var weatherTask = weather.GetTripWeatherAsync(d, req.DepartureDate, req.ReturnDate, ct);
        var outTask = flights.SearchAsync(req.OriginCode, d.Code, req.DepartureDate, req.Travelers, ct);
        var retTask = flights.SearchAsync(d.Code, req.OriginCode, req.ReturnDate, req.Travelers, ct);
        var hotelTask = hotels.SearchAsync(d.Code, req.DepartureDate, req.ReturnDate, req.Travelers, ct);
        await Task.WhenAll(weatherTask, outTask, retTask, hotelTask);

        var wx = weatherTask.Result;
        var outbound = outTask.Result;
        var inbound = retTask.Result;
        var hotelList = hotelTask.Result;
        if (outbound.Count == 0 || inbound.Count == 0 || hotelList.Count == 0) return null;

        // ---- Cost estimate ----
        var bestOut = outbound[0];
        var bestRet = inbound[0];
        var flightCost = (bestOut.PricePerPerson + bestRet.PricePerPerson) * req.Travelers;
        var dailyCost = d.DailyCostPerPerson * req.Travelers * Math.Max(1, nights);
        var rooms = hotelList[0].Rooms;
        var hotelAllowancePerNight = (req.TotalBudget - flightCost - dailyCost) / Math.Max(1, nights * rooms);

        var pickedHotels = PickHotels(hotelList, hotelAllowancePerNight);
        var hotelCost = pickedHotels[0].TotalPrice;

        var total = flightCost + hotelCost + dailyCost;
        var ratio = (double)(total / req.TotalBudget);
        if (ratio > 1.5) return null; // way out of budget – not worth showing

        // ---- Scores ----
        var weatherScore = WeatherScore(d, wx, req);
        var budgetScore = ratio <= 0.85 ? 40 : ratio <= 1.0 ? 40 - (ratio - 0.85) / 0.15 * 10 : Math.Max(0, 30 - (ratio - 1) * 120);
        var leftover = ratio < 1 ? Math.Min(1, (1 - ratio) / 0.4) : 0;
        var hotelQuality = Math.Clamp((pickedHotels[0].Rating - 3.5) / 1.4, 0, 1);
        var valueScore = 5 * leftover + 5 * hotelQuality;
        var totalScore = Math.Round(weatherScore + budgetScore + valueScore, 1);

        var cost = new CostBreakdown(flightCost, hotelCost, dailyCost, total, req.TotalBudget, req.TotalBudget - total);

        return new DestinationRecommendation(
            d.Code, d.City, d.Country, d.IsDomestic, d.Tags, d.Description,
            new ScoreBreakdown(Math.Round(weatherScore, 1), Math.Round(budgetScore, 1), Math.Round(valueScore, 1), totalScore),
            wx, cost, total <= req.TotalBudget,
            BuildReasons(d, wx, cost, bestOut, req),
            outbound.Take(3).ToList(), inbound.Take(3).ToList(), pickedHotels);
    }

    /// <summary>Recommended (best rated within allowance), budget pick and a splurge option.</summary>
    private static List<HotelOption> PickHotels(IReadOnlyList<HotelOption> all, decimal allowancePerNight)
    {
        var cheapest = all.MinBy(h => h.PricePerNight)!;
        var affordable = all.Where(h => h.PricePerNight <= allowancePerNight).ToList();
        var recommended = affordable.Count > 0
            ? affordable.OrderByDescending(h => h.Rating).ThenBy(h => h.PricePerNight).First()
            : cheapest;
        var splurge = all.OrderByDescending(h => h.Rating).ThenByDescending(h => h.Stars).First();

        var picks = new List<HotelOption> { recommended with { Tag = "Recommended" } };
        if (cheapest.Id != recommended.Id) picks.Add(cheapest with { Tag = "Budget pick" });
        if (splurge.Id != recommended.Id && splurge.Id != cheapest.Id) picks.Add(splurge with { Tag = "Top rated" });
        return picks;
    }

    private static double WeatherScore(Destination d, WeatherSummary wx, TripRequest req)
    {
        // 1) Temperature fit (0-30)
        double tempScore;
        if (req.MinTempC is not null || req.MaxTempC is not null)
        {
            tempScore = RangeScore(wx.AvgHighC, req.MinTempC ?? -50, req.MaxTempC ?? 60, 30, 3.5);
        }
        else
        {
            tempScore = req.Weather switch
            {
                WeatherPreference.Warm or WeatherPreference.Beach => RangeScore(wx.AvgHighC, 27, 33, 30, 3.5),
                WeatherPreference.Mild => RangeScore(wx.AvgHighC, 18, 26, 30, 3.5),
                WeatherPreference.Cool => RangeScore(wx.AvgHighC, 6, 18, 30, 3.5),
                WeatherPreference.Snow => RangeScore(wx.AvgLowC, -20, 0, 30, 4),
                _ => RangeScore(wx.AvgHighC, 20, 30, 30, 3)
            };
        }

        // 2) Rain (0-10)
        double rainScore = req.Weather == WeatherPreference.Snow
            ? 10 * (1 - wx.RainRisk * 0.4)
            : wx.RainRisk <= 0.15 ? 10 : wx.RainRisk >= 0.6 ? 0 : 10 * (0.6 - wx.RainRisk) / 0.45;

        // 3) Style match (0-10)
        double style = req.Weather switch
        {
            WeatherPreference.Cool => d.Tags.Contains("mountains") ? 10 : 4,
            WeatherPreference.Warm => d.Tags.Contains("beach") || d.Tags.Contains("city") ? 10 : 6,
            _ => 10
        };

        return tempScore + rainScore + style;
    }

    private static double RangeScore(double value, double min, double max, double maxPoints, double penaltyPerDegree)
    {
        if (value >= min && value <= max) return maxPoints;
        var off = value < min ? min - value : value - max;
        return Math.Max(0, maxPoints - off * penaltyPerDegree);
    }

    private static string[] BuildReasons(Destination d, WeatherSummary wx, CostBreakdown cost, FlightOption flight, TripRequest req)
    {
        var reasons = new List<string>
        {
            $"{wx.Conditions}: about {wx.AvgHighC:0}°C by day and {wx.AvgLowC:0}°C at night ({wx.Source.ToLowerInvariant()})."
        };

        reasons.Add(cost.Remaining >= 0
            ? $"Fits your budget with {Money(cost.Remaining)} to spare."
            : $"About {Money(-cost.Remaining)} over budget — consider fewer nights or a budget hotel.");

        reasons.Add($"Best flight: {flight.Airline} {(flight.Stops == 0 ? "non-stop" : $"via {flight.Via}")}, " +
                    $"{flight.DurationMinutes / 60}h {flight.DurationMinutes % 60}m, {Money(flight.PricePerPerson)} per person.");

        if (wx.RainRisk >= 0.5) reasons.Add("Heads-up: it's the rainy season there.");
        if (wx.AvgHighC >= 37) reasons.Add("Heads-up: very hot — plan outdoor sightseeing for mornings/evenings.");
        if (req.Weather == WeatherPreference.Snow && wx.AvgLowC <= -5) reasons.Add("Good odds of snow on the ground.");
        if (!d.IsDomestic) reasons.Add("International trip — check passport/visa requirements.");

        return reasons.ToArray();
    }

    private static string Money(decimal amount) => "₹" + amount.ToString("N0", India);
}
