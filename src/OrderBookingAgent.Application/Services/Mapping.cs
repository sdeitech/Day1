using OrderBookingAgent.Application.DTOs;
using OrderBookingAgent.Domain.Entities;
using OrderBookingAgent.Domain.ValueObjects;

namespace OrderBookingAgent.Application.Services;

public static class Mapping
{
    public static ProductDto ToDto(this Product p) =>
        new(p.Id, p.Sku, p.Name, p.Description, p.Category, p.UnitPrice, p.Currency, p.AvailableQuantity, p.Status.ToString(), p.IsOrderable);

    public static AddressDto? ToDto(this DeliveryAddress? a) =>
        a is null ? null : new AddressDto(a.Line1, a.Line2, a.City, a.State, a.PostalCode, a.Country);

    public static DeliveryAddress ToDomain(this AddressDto a) =>
        new(a.Line1, a.Line2, a.City, a.State, a.PostalCode, a.Country);

    public static OrderLineDto ToDto(this OrderLine l) =>
        new(l.ProductId, l.Sku, l.ProductName, l.UnitPrice, l.Quantity, l.DiscountPercent, l.LineDiscount, l.LineTotal);

    public static IReadOnlyList<string> MissingFields(this Order o)
    {
        var missing = new List<string>();
        if (o.Lines.Count == 0) missing.Add("items");
        if (string.IsNullOrWhiteSpace(o.CustomerName)) missing.Add("customerName");
        if (string.IsNullOrWhiteSpace(o.CustomerEmail)) missing.Add("email");
        if (string.IsNullOrWhiteSpace(o.CustomerPhone)) missing.Add("phone");
        if (o.DeliveryAddress is null) missing.Add("deliveryAddress");
        return missing;
    }

    public static OrderSummaryDto ToSummary(this Order o) =>
        new(o.Id, o.OrderNumber, o.Status.ToString(), o.Version, o.CustomerName, o.CustomerEmail, o.CustomerPhone,
            o.DeliveryAddress.ToDto(), o.Lines.OrderBy(l => l.ProductName).Select(l => l.ToDto()).ToList(),
            o.Subtotal, o.DiscountTotal, o.TaxAmount, o.DeliveryCharge, o.GrandTotal, o.Currency,
            o.MissingFields(), o.CreatedAtUtc, o.ConfirmedAtUtc, o.CancellationReason);

    public static OrderStatusDto ToStatusDto(this Order o) =>
        new(o.Id, o.OrderNumber, o.Status.ToString(), o.GrandTotal, o.Currency, o.UpdatedAtUtc, o.CancellationReason);
}
