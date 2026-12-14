using BookingAgent.Application.Abstractions;
using BookingAgent.Application.Common;
using BookingAgent.Application.Contracts;
using BookingAgent.Domain.Entities;
using BookingAgent.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace BookingAgent.Application.Services;

public sealed record PricedLine(CatalogItem Item, int Quantity, IReadOnlyList<CatalogItemOption> Options, decimal UnitPrice, string? OptionsText);

public sealed record PricedOrder(OrderQuoteDto Quote, Restaurant? Restaurant, IReadOnlyList<PricedLine> Lines, DateTime? ScheduledUtc);

/// <summary>All money maths and order validation happens here, never in the LLM.</summary>
public class PricingService
{
    private readonly IAppDbContext _db;
    private readonly IClock _clock;
    private readonly BusinessOptions _opt;

    public PricingService(IAppDbContext db, IClock clock, IOptions<BusinessOptions> opt) { _db = db; _clock = clock; _opt = opt.Value; }

    private static decimal R(decimal v) => Math.Round(v, 2, MidpointRounding.AwayFromZero);

    public async Task<Result<PricedOrder>> PriceAsync(OrderRequest req, CancellationToken ct)
    {
        var issues = new List<ValidationIssue>();
        if (req.Items == null || req.Items.Count == 0)
            return Result<PricedOrder>.Invalid(new[] { new ValidationIssue("MISSING", "items", "Your order has no items.") });
        if (req.Items.Count > 30)
            return Result<PricedOrder>.Invalid(new[] { new ValidationIssue("TOO_MANY", "items", "An order can contain at most 30 different items.") });

        Restaurant? restaurant = null;
        if (req.Kind == CatalogItemKind.Food)
        {
            if (req.RestaurantId == null)
                return Result<PricedOrder>.Invalid(new[] { new ValidationIssue("MISSING", "restaurantId", "Please choose a restaurant.") });
            restaurant = await _db.Restaurants.AsNoTracking().FirstOrDefaultAsync(r => r.Id == req.RestaurantId && r.IsActive, ct);
            if (restaurant == null) return Result<PricedOrder>.Fail(ErrorCodes.NotFound, "Restaurant not found.");
        }

        // Merge duplicate lines of the same item+options so stock checks are correct.
        var requested = req.Items.GroupBy(i => (i.CatalogItemId, Opts: string.Join(',', (i.OptionIds ?? Array.Empty<Guid>()).OrderBy(x => x))))
            .Select(g => new OrderLineRequest(g.Key.CatalogItemId, g.Sum(x => x.Quantity), g.First().OptionIds)).ToList();
        var ids = requested.Select(x => x.CatalogItemId).Distinct().ToList();
        var items = await _db.CatalogItems.AsNoTracking().Include(i => i.Options).Where(i => ids.Contains(i.Id)).ToDictionaryAsync(i => i.Id, ct);

        var lines = new List<PricedLine>();
        foreach (var line in requested)
        {
            if (!items.TryGetValue(line.CatalogItemId, out var item))
            { issues.Add(new("NOT_FOUND", "items", "One of the items does not exist.")); continue; }
            if (item.Kind != req.Kind || (req.Kind == CatalogItemKind.Food && item.RestaurantId != req.RestaurantId))
            { issues.Add(new("MIXED_ORDER", "items", $"“{item.Name}” can't be ordered together with the rest of this order.")); continue; }
            if (!item.IsAvailable)
            { issues.Add(new("UNAVAILABLE", "items", $"“{item.Name}” is not available right now.")); continue; }
            if (line.Quantity < 1)
            { issues.Add(new("INVALID_QUANTITY", "quantity", $"Quantity for “{item.Name}” must be at least 1.")); continue; }
            if (line.Quantity > item.MaxPerOrder)
            { issues.Add(new("MAX_QUANTITY", "quantity", $"You can order at most {item.MaxPerOrder} of “{item.Name}”.")); continue; }
            if (item.StockQuantity is { } stock && stock < line.Quantity)
            {
                issues.Add(new("OUT_OF_STOCK", "quantity", stock == 0 ? $"“{item.Name}” is out of stock." : $"Only {stock} of “{item.Name}” left in stock."));
                continue;
            }

            var chosen = new List<CatalogItemOption>();
            foreach (var oid in (line.OptionIds ?? Array.Empty<Guid>()).Distinct())
            {
                var opt = item.Options.FirstOrDefault(o => o.Id == oid && o.IsAvailable);
                if (opt == null) issues.Add(new("INVALID_OPTION", "options", $"An option is not available for “{item.Name}”."));
                else chosen.Add(opt);
            }
            if (chosen.Count(o => o.Kind == OptionKind.Variant) > 1)
                issues.Add(new("INVALID_OPTION", "options", $"Please choose only one variant for “{item.Name}”."));

            var unit = item.UnitPrice + chosen.Sum(o => o.PriceDelta);
            lines.Add(new PricedLine(item, line.Quantity, chosen, R(unit), chosen.Count == 0 ? null : string.Join(", ", chosen.Select(o => o.Name))));
        }
        if (issues.Count > 0) return Result<PricedOrder>.Invalid(issues);

        var subtotal = R(lines.Sum(l => l.UnitPrice * l.Quantity));
        decimal discount = 0, deliveryFee = 0, taxRate;
        int minutes;
        DateTime? scheduledUtc = null;

        if (restaurant != null)
        {
            taxRate = restaurant.TaxRate;
            minutes = restaurant.PrepMinutes;
            if (req.Fulfillment == FulfillmentType.Delivery)
            {
                if (!restaurant.AcceptsDelivery) issues.Add(new("NO_DELIVERY", "fulfillment", "This restaurant does not offer delivery."));
                else
                {
                    deliveryFee = restaurant.DeliveryFee; minutes += 20;
                    if (!OrderRules.IsCovered(restaurant, req.DeliveryPostalCode))
                        issues.Add(new("OUT_OF_COVERAGE", "deliveryPostalCode", "That address is outside this restaurant's delivery area."));
                }
            }
            else if (!restaurant.AcceptsPickup) issues.Add(new("NO_PICKUP", "fulfillment", "This restaurant does not offer pickup."));

            if (restaurant.DiscountPercent > 0 && subtotal >= restaurant.DiscountThreshold)
                discount = R(subtotal * restaurant.DiscountPercent / 100m);
            if (subtotal < restaurant.MinimumOrder)
                issues.Add(new("MIN_ORDER", "items", $"The minimum order is {restaurant.MinimumOrder:0.00} {_opt.Currency}; your subtotal is {subtotal:0.00}."));

            if (!string.IsNullOrWhiteSpace(req.ScheduledLocal))
            {
                var tz = TimeZones.Find(restaurant.TimeZoneId);
                if (!DateTime.TryParseExact(req.ScheduledLocal, "yyyy-MM-dd'T'HH:mm", null, System.Globalization.DateTimeStyles.None, out var local))
                    issues.Add(new("INVALID_DATE", "scheduledFor", "The preferred time is not a valid date and time."));
                else
                {
                    var utc = TimeZones.ToUtc(DateOnly.FromDateTime(local), TimeOnly.FromDateTime(local), tz);
                    if (utc == null || utc < _clock.UtcNow.AddMinutes(minutes))
                        issues.Add(new("PAST_DATE", "scheduledFor", $"Orders need at least {minutes} minutes of preparation time."));
                    else if (utc > _clock.UtcNow.AddDays(7))
                        issues.Add(new("TOO_FAR", "scheduledFor", "Orders can be scheduled at most 7 days ahead."));
                    else
                    {
                        var t = TimeOnly.FromDateTime(local);
                        if (t < restaurant.OpensAt || t > restaurant.ClosesAt)
                            issues.Add(new("CLOSED", "scheduledFor", $"The restaurant is open {restaurant.OpensAt:HH:mm}–{restaurant.ClosesAt:HH:mm}."));
                        else scheduledUtc = DateTime.SpecifyKind(utc.Value, DateTimeKind.Utc);
                    }
                }
            }
            else
            {
                var tz = TimeZones.Find(restaurant.TimeZoneId);
                var nowLocal = TimeOnly.FromDateTime(TimeZones.ToLocal(_clock.UtcNow, tz));
                if (nowLocal < restaurant.OpensAt || nowLocal.AddMinutes(minutes) > restaurant.ClosesAt)
                    issues.Add(new("CLOSED", "scheduledFor", $"The restaurant is currently closed (open {restaurant.OpensAt:HH:mm}–{restaurant.ClosesAt:HH:mm}). Choose a later time."));
            }
        }
        else
        {
            taxRate = _opt.ProductTaxRate; minutes = 24 * 60 * 2;
            if (req.Fulfillment != FulfillmentType.Delivery)
                issues.Add(new("DELIVERY_ONLY", "fulfillment", "Product orders are delivered to an address."));
            deliveryFee = subtotal >= _opt.ProductFreeShippingThreshold ? 0 : _opt.ProductShippingFee;
        }

        if (req.Fulfillment == FulfillmentType.Delivery)
        {
            if (string.IsNullOrWhiteSpace(req.DeliveryAddress) || req.DeliveryAddress.Trim().Length < 5)
                issues.Add(new("MISSING", "deliveryAddress", "A delivery address is required."));
            if (string.IsNullOrWhiteSpace(req.DeliveryPostalCode))
                issues.Add(new("MISSING", "deliveryPostalCode", "A delivery postal code is required."));
        }
        if (req.SpecialInstructions is { Length: > 300 })
            issues.Add(new("TOO_LONG", "specialInstructions", "Special instructions are limited to 300 characters."));
        if (issues.Count > 0) return Result<PricedOrder>.Invalid(issues);

        var tax = R((subtotal - discount) * taxRate);
        var total = R(subtotal - discount + deliveryFee + tax);
        var quote = new OrderQuoteDto(
            lines.Select(l => new QuoteLineDto(l.Item.Id, l.Item.Name, l.Quantity, l.UnitPrice, l.OptionsText, R(l.UnitPrice * l.Quantity))).ToList(),
            subtotal, discount, deliveryFee, tax, total, _opt.Currency, minutes);
        return Result<PricedOrder>.Ok(new PricedOrder(quote, restaurant, lines, scheduledUtc));
    }
}
