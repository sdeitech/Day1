namespace OrderBookingAgent.Domain.ValueObjects;

/// <summary>Immutable delivery address value object (persisted as an owned type).</summary>
public sealed record DeliveryAddress(
    string Line1,
    string? Line2,
    string City,
    string State,
    string PostalCode,
    string Country)
{
    public override string ToString() =>
        string.Join(", ", new[] { Line1, Line2, City, State, PostalCode, Country }.Where(p => !string.IsNullOrWhiteSpace(p)));
}
