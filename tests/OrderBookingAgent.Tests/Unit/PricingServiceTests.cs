using OrderBookingAgent.Application.Options;
using OrderBookingAgent.Application.Services;
using OrderBookingAgent.Domain.Entities;
using OrderBookingAgent.Domain.Enums;

namespace OrderBookingAgent.Tests.Unit;

public class PricingServiceTests
{
    private static readonly PricingService Pricing = new(Microsoft.Extensions.Options.Options.Create(new CommerceOptions()));

    private static Product P(int id, decimal price) => new(id, $"SKU-{id}", $"Product {id}", "d", "Cat", price, "INR", 100, ProductStatus.Active);

    [Fact]
    public void Small_order_adds_delivery_charge_and_gst()
    {
        var result = Pricing.Calculate([new PricingLineInput(P(1, 199m), 2)]);

        Assert.Equal(398m, result.Subtotal);
        Assert.Equal(0m, result.DiscountTotal);
        Assert.Equal(71.64m, result.TaxAmount);       // 18% of 398
        Assert.Equal(99m, result.DeliveryCharge);      // below 999 free-delivery threshold
        Assert.Equal(568.64m, result.GrandTotal);
        Assert.Equal("INR", result.Currency);
    }

    [Fact]
    public void Bulk_quantity_gets_line_discount_and_free_delivery()
    {
        var result = Pricing.Calculate([new PricingLineInput(P(1, 349m), 5)]);

        Assert.Equal(1745m, result.Subtotal);
        Assert.Equal(87.25m, result.Lines[0].LineDiscount); // 5% bulk discount
        Assert.Equal(1657.75m, result.Lines[0].LineTotal);
        Assert.Equal(0m, result.DeliveryCharge);
        Assert.Equal(298.40m, result.TaxAmount);            // 18% of 1657.75 = 298.395 -> 298.40
        Assert.Equal(1956.15m, result.GrandTotal);
    }

    [Fact]
    public void Large_order_gets_order_level_discount()
    {
        var result = Pricing.Calculate([new PricingLineInput(P(1, 58990m), 2), new PricingLineInput(P(2, 1299m), 1)]);

        Assert.Equal(119279m, result.Subtotal);
        Assert.Equal(3578.37m, result.OrderDiscount);       // 3% of 119279
        Assert.Equal(115700.63m, result.TaxableAmount);
        Assert.Equal(20826.11m, result.TaxAmount);
        Assert.Equal(136526.74m, result.GrandTotal);
        Assert.Contains(result.AppliedRules, r => r.Contains("Order discount"));
    }

    [Fact]
    public void Line_quote_uses_same_rules()
    {
        var quote = Pricing.QuoteLine(P(7, 1000m), 5);
        Assert.Equal(5m, quote.DiscountPercent);
        Assert.Equal(4750m, quote.LineTotal);
    }
}
