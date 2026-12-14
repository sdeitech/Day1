using TravelAgent.Api.Models;

namespace TravelAgent.Api.Services.Providers;

/// <summary>
/// Swap the mock implementations for real ones later (Amadeus, Skyscanner, TBO, Expedia Rapid, Booking.com...)
/// by registering a different class in Program.cs. Nothing else in the app needs to change.
/// </summary>
public interface IFlightProvider
{
    Task<IReadOnlyList<FlightOption>> SearchAsync(string fromCode, string toCode, DateOnly date, int travelers, CancellationToken ct = default);
}

public interface IHotelProvider
{
    Task<IReadOnlyList<HotelOption>> SearchAsync(string destinationCode, DateOnly checkIn, DateOnly checkOut, int guests, CancellationToken ct = default);
}

internal static class Geo
{
    public static double DistanceKm(double lat1, double lon1, double lat2, double lon2)
    {
        const double R = 6371;
        double dLat = ToRad(lat2 - lat1), dLon = ToRad(lon2 - lon1);
        double a = Math.Sin(dLat / 2) * Math.Sin(dLat / 2) +
                   Math.Cos(ToRad(lat1)) * Math.Cos(ToRad(lat2)) * Math.Sin(dLon / 2) * Math.Sin(dLon / 2);
        return 2 * R * Math.Asin(Math.Sqrt(a));
    }

    private static double ToRad(double deg) => deg * Math.PI / 180;
}

internal static class StableHash
{
    /// <summary>FNV-1a. string.GetHashCode() is randomised per process, so mock data would change on every restart.</summary>
    public static int Of(string s)
    {
        unchecked
        {
            uint h = 2166136261;
            foreach (var c in s) { h ^= c; h *= 16777619; }
            return (int)(h & 0x7FFFFFFF);
        }
    }
}

internal static class Season
{
    /// <summary>Rough Indian travel-season demand multiplier (holidays, summer vacations, Diwali/Christmas).</summary>
    public static double DemandMultiplier(DateOnly date) => date.Month switch
    {
        12 => date.Day >= 20 ? 1.45 : 1.2,
        1 => date.Day <= 3 ? 1.4 : 1.05,
        5 or 6 => 1.25,
        10 or 11 => 1.15,
        7 or 8 => 0.85,
        _ => 1.0
    };
}
