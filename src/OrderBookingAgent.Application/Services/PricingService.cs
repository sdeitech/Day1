using Microsoft.Extensions.Options;
using OrderBookingAgent.Application.DTOs;
using OrderBookingAgent.Application.Options;
using OrderBookingAgent.Domain.Entities;

namespace OrderBookingAgent.Application.Services;

public sealed record PricingLineInput(Product Product, int Quantity);

/// <summary>
/// Deterministic pricing engine. All money values are computed here (never by the LLM) using decimal arithmetic
/// and banker-safe rounding (AwayFromZero, 2 decimal places).
/// </summary>
public sealed class PricingService(IOptions<CommerceOptions> options)
{
    private readonly CommerceOptions _options = options.Value;

    public string Currency => _options.Currency;

    public PriceBreakdownDto Calculate(IReadOnlyList<PricingLineInput> inputs)
    {
        var rules = new List<string>();
        var lines = new List<OrderLineDto>(inputs.Count);

        foreach (var input in inputs)
        {
            var gross = Round(input.Product.UnitPrice * input.Quantity);
            var discountPercent = input.Quantity >= _options.BulkDiscountMinQuantity ? _options.BulkDiscountPercent : 0m;
            var lineDiscount = Round(gross * discountPercent / 100m);
            if (discountPercent > 0)
            {
                rules.Add($"Bulk discount {discountPercent}% on {input.Product.Name} (qty >= {_options.BulkDiscountMinQuantity})");
            }

            lines.Add(new OrderLineDto(input.Product.Id, input.Product.Sku, input.Product.Name, input.Product.UnitPrice,
                input.Quantity, discountPercent, lineDiscount, gross - lineDiscount));
        }

        var subtotal = lines.Sum(l => Round(l.UnitPrice * l.Quantity));
        var lineDiscounts = lines.Sum(l => l.LineDiscount);
        var afterLineDiscounts = subtotal - lineDiscounts;

        var orderDiscount = 0m;
        if (lines.Count > 0 && afterLineDiscounts >= _options.OrderDiscountThreshold)
        {
            orderDiscount = Round(afterLineDiscounts * _options.OrderDiscountPercent / 100m);
            rules.Add($"Order discount {_options.OrderDiscountPercent}% (subtotal >= {_options.CurrencySymbol}{_options.OrderDiscountThreshold:N0})");
        }

        var taxable = afterLineDiscounts - orderDiscount;
        var tax = Round(taxable * _options.TaxRatePercent / 100m);
        var delivery = lines.Count == 0 || taxable >= _options.FreeDeliveryThreshold ? 0m : _options.DeliveryCharge;
        if (lines.Count > 0)
        {
            rules.Add(delivery == 0 ? "Free delivery" : $"Delivery charge {_options.CurrencySymbol}{delivery:N2} (orders below {_options.CurrencySymbol}{_options.FreeDeliveryThreshold:N0})");
            rules.Add($"GST {_options.TaxRatePercent}%");
        }

        return new PriceBreakdownDto(lines, subtotal, lineDiscounts, orderDiscount, lineDiscounts + orderDiscount, taxable,
            _options.TaxRatePercent, tax, delivery, taxable + tax + delivery, _options.Currency, rules);
    }

    public PriceQuoteDto QuoteLine(Product product, int quantity)
    {
        var line = Calculate([new PricingLineInput(product, quantity)]).Lines[0];
        return new PriceQuoteDto(product.Id, product.Name, product.Sku, quantity, product.UnitPrice, line.DiscountPercent,
            line.LineDiscount, line.LineTotal, _options.Currency);
    }

    private static decimal Round(decimal value) => Math.Round(value, 2, MidpointRounding.AwayFromZero);
}
