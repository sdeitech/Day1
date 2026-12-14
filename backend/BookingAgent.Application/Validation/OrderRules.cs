using BookingAgent.Domain.Entities;

namespace BookingAgent.Application.Services;

public static class OrderRules
{
    public static bool IsCovered(Restaurant r, string? postalCode)
    {
        if (!r.AcceptsDelivery || string.IsNullOrWhiteSpace(postalCode)) return false;
        var p = postalCode.Replace(" ", "").ToUpperInvariant();
        return r.DeliveryPostalPrefixes
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Any(prefix => p.StartsWith(prefix.Replace(" ", "").ToUpperInvariant()));
    }
}
