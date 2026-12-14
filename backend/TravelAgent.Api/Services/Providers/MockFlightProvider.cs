using TravelAgent.Api.Data;
using TravelAgent.Api.Models;

namespace TravelAgent.Api.Services.Providers;

/// <summary>
/// Generates realistic-looking, deterministic sample flights (same search => same results).
/// Prices are estimates, NOT live fares.
/// </summary>
public class MockFlightProvider : IFlightProvider
{
    private static readonly (string Name, string Code)[] DomesticAirlines =
        [("IndiGo", "6E"), ("Air India", "AI"), ("Akasa Air", "QP"), ("Air India Express", "IX"), ("SpiceJet", "SG")];

    private static readonly (string Name, string Code, string Hub)[] InternationalAirlines =
        [("Air India", "AI", "DEL"), ("IndiGo", "6E", "DEL"), ("Emirates", "EK", "DXB"), ("Qatar Airways", "QR", "DOH"),
         ("Etihad", "EY", "AUH"), ("Singapore Airlines", "SQ", "SIN"), ("Thai Airways", "TG", "BKK"),
         ("Turkish Airlines", "TK", "IST"), ("Lufthansa", "LH", "FRA"), ("SriLankan", "UL", "CMB")];

    public Task<IReadOnlyList<FlightOption>> SearchAsync(string fromCode, string toCode, DateOnly date, int travelers, CancellationToken ct = default)
    {
        var from = DestinationCatalog.FindAirport(fromCode);
        var to = DestinationCatalog.FindAirport(toCode);
        if (from is null || to is null || from.Value.Code == to.Value.Code)
            return Task.FromResult<IReadOnlyList<FlightOption>>([]);

        var f = from.Value; var t = to.Value;
        var distance = Geo.DistanceKm(f.Lat, f.Lon, t.Lat, t.Lon);
        var isDomestic = DestinationCatalog.FindDestination(t.Code)?.IsDomestic != false
                         && DestinationCatalog.FindDestination(f.Code)?.IsDomestic != false;

        var rng = new Random(StableHash.Of($"{f.Code}-{t.Code}-{date:yyyyMMdd}"));
        var daysAhead = date.DayNumber - DateOnly.FromDateTime(DateTime.UtcNow).DayNumber;
        var urgency = daysAhead switch { < 7 => 1.6, < 21 => 1.25, < 45 => 1.05, _ => 0.95 };
        var baseFare = isDomestic ? 2200 + distance * 4.2 : 3500 + distance * 3.8;
        baseFare *= Season.DemandMultiplier(date) * urgency;

        var results = new List<FlightOption>();
        int count = isDomestic ? 6 : 7;
        for (int i = 0; i < count; i++)
        {
            string airline, code; string? via = null; int stops;
            if (isDomestic)
            {
                (airline, code) = DomesticAirlines[rng.Next(DomesticAirlines.Length)];
                stops = distance > 1400 && rng.NextDouble() < 0.35 ? 1 : (rng.NextDouble() < 0.15 ? 1 : 0);
                if (stops == 1) via = new[] { "DEL", "BOM", "BLR", "HYD" }.Where(c => c != f.Code && c != t.Code).ElementAt(rng.Next(2));
            }
            else
            {
                var a = InternationalAirlines[rng.Next(InternationalAirlines.Length)];
                (airline, code) = (a.Name, a.Code);
                bool hubIsEndpoint = a.Hub == f.Code || a.Hub == t.Code;
                bool indianCarrier = a.Code is "AI" or "6E";
                stops = hubIsEndpoint || (indianCarrier && distance < 5000) ? 0 : 1;
                if (stops == 1) via = indianCarrier ? "DEL" : a.Hub;
                if (via == f.Code || via == t.Code) { stops = 0; via = null; }
            }

            var cruise = distance / 780.0 * 60 + 35;                      // minutes in the air
            var layover = stops == 0 ? 0 : rng.Next(75, 260);
            var duration = (int)Math.Round((cruise * (stops == 0 ? 1 : 1.12) + layover) / 5) * 5;

            var depHour = rng.Next(5, 23);
            var dep = date.ToDateTime(new TimeOnly(depHour, rng.Next(0, 12) * 5));
            var price = baseFare * (0.82 + rng.NextDouble() * 0.5) * (stops == 0 ? 1.1 : 0.9);
            if (airline is "Emirates" or "Singapore Airlines" or "Qatar Airways" or "Lufthansa") price *= 1.15;
            if (airline is "IndiGo" or "Akasa Air" or "Air India Express" or "SpiceJet") price *= 0.93;

            results.Add(new FlightOption(
                airline, $"{code} {rng.Next(100, 999)}", f.Code, t.Code, dep, dep.AddMinutes(duration),
                duration, stops, via, Math.Round((decimal)price / 10) * 10, "Economy", null));
        }

        return Task.FromResult<IReadOnlyList<FlightOption>>(Tag(results));
    }

    /// <summary>Sort by "value" (price + time cost) and tag cheapest / fastest / best value.</summary>
    internal static IReadOnlyList<FlightOption> Tag(List<FlightOption> flights)
    {
        if (flights.Count == 0) return flights;
        decimal Value(FlightOption x) => x.PricePerPerson + x.DurationMinutes * 8m + x.Stops * 1500m;

        var cheapest = flights.MinBy(x => x.PricePerPerson)!;
        var fastest = flights.MinBy(x => x.DurationMinutes)!;
        var best = flights.MinBy(Value)!;

        return flights
            .Select(x => x with
            {
                Tag = x == best ? "Best value" : x == cheapest ? "Cheapest" : x == fastest ? "Fastest" : null
            })
            .OrderBy(Value)
            .ToList();
    }
}
