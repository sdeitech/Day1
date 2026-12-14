using TravelAgent.Api.Data;
using TravelAgent.Api.Models;

namespace TravelAgent.Api.Services.Providers;

/// <summary>
/// Generates deterministic sample hotels per destination (fictional names). Prices are estimates.
/// </summary>
public class MockHotelProvider : IHotelProvider
{
    private static readonly string[] Prefixes = ["The", "Hotel", "Grand", "Royal", "Blue", "Green", "Golden", "Silver"];
    private static readonly string[] Nouns = ["Residency", "Retreat", "Inn", "Suites", "Palace", "Courtyard", "Haven", "Lodge", "Stay", "Heights"];

    private static readonly string[] BaseAmenities = ["Free Wi-Fi", "Breakfast included", "Air conditioning", "24h front desk"];
    private static readonly string[] MidAmenities = ["Pool", "Restaurant", "Airport transfer", "Gym", "Room service", "Bar"];
    private static readonly string[] LuxAmenities = ["Spa", "Infinity pool", "Fine dining", "Butler service", "Private beach", "Concierge"];

    public Task<IReadOnlyList<HotelOption>> SearchAsync(string destinationCode, DateOnly checkIn, DateOnly checkOut, int guests, CancellationToken ct = default)
    {
        var d = DestinationCatalog.FindDestination(destinationCode);
        if (d is null) return Task.FromResult<IReadOnlyList<HotelOption>>([]);

        var nights = Math.Max(1, checkOut.DayNumber - checkIn.DayNumber);
        var rooms = Math.Max(1, (int)Math.Ceiling(Math.Max(1, guests) / 2.0));
        var rng = new Random(StableHash.Of($"{d.Code}-hotels"));      // same hotels every time…
        var priceRng = new Random(StableHash.Of($"{d.Code}-{checkIn:yyyyMMdd}")); // …prices vary by date
        var season = Season.DemandMultiplier(checkIn);

        string[] areas = d.Tags.Contains("beach")
            ? new[] { "Beachfront", "Town centre", "Near the beach", "Quiet bay" }
            : d.Tags.Contains("mountains")
                ? new[] { "Hillside", "Town centre", "Valley view", "Near the mall road" }
                : new[] { "City centre", "Old town", "Business district", "Near the airport" };

        // (stars, base INR per night)
        (int Stars, double Base)[] tiers = [(2, 1600), (3, 2600), (3, 3400), (4, 5200), (4, 6800), (5, 11000), (5, 16000), (3, 2900)];

        var list = new List<HotelOption>();
        var usedNames = new HashSet<string>();
        for (int i = 0; i < tiers.Length; i++)
        {
            var (stars, basePrice) = tiers[i];
            string name;
            do
            {
                name = $"{Prefixes[rng.Next(Prefixes.Length)]} {ShortCity(d.City)} {Nouns[rng.Next(Nouns.Length)]}";
            } while (!usedNames.Add(name));

            var amenities = BaseAmenities.Take(2 + Math.Min(stars, 2))
                .Concat(stars >= 3 ? MidAmenities.OrderBy(_ => rng.Next()).Take(stars - 1) : Enumerable.Empty<string>())
                .Concat(stars >= 5 ? LuxAmenities.OrderBy(_ => rng.Next()).Take(3) : Enumerable.Empty<string>())
                .ToArray();

            var rating = Math.Round(Math.Min(4.9, 3.3 + stars * 0.25 + rng.NextDouble() * 0.6), 1);
            var price = basePrice * d.HotelPriceIndex * season * (0.85 + priceRng.NextDouble() * 0.35);
            var perNight = Math.Round((decimal)price / 50) * 50;

            list.Add(new HotelOption(
                $"{d.Code}-H{i + 1}", name, areas[rng.Next(areas.Length)], stars, rating,
                perNight, nights, rooms, perNight * nights * rooms, amenities, null));
        }

        return Task.FromResult<IReadOnlyList<HotelOption>>(list.OrderBy(h => h.PricePerNight).ToList());
    }

    private static string ShortCity(string city) => city.Split(',', '&')[0].Trim();
}
