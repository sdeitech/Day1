using BookingAgent.Application.Abstractions;
using BookingAgent.Application.Common;
using BookingAgent.Application.Contracts;
using BookingAgent.Domain.Entities;
using BookingAgent.Domain.Enums;
using Microsoft.EntityFrameworkCore;

namespace BookingAgent.Application.Services;

public class CatalogService
{
    private readonly IAppDbContext _db;
    public CatalogService(IAppDbContext db) => _db = db;

    public async Task<IReadOnlyList<RestaurantDto>> GetRestaurantsAsync(string? query, CancellationToken ct)
    {
        var q = _db.Restaurants.AsNoTracking().Where(r => r.IsActive);
        if (!string.IsNullOrWhiteSpace(query))
        {
            var s = query.Trim();
            q = q.Where(r => r.Name.Contains(s) || r.Cuisine.Contains(s));
        }
        var list = await q.OrderBy(r => r.Name).Take(25).ToListAsync(ct);
        return list.Select(r => new RestaurantDto(r.Id, r.Name, r.Cuisine, r.Address, r.OpensAt.ToString("HH:mm"),
            r.ClosesAt.ToString("HH:mm"), r.AcceptsDelivery, r.AcceptsPickup, r.DeliveryFee, r.MinimumOrder, r.TimeZoneId)).ToList();
    }

    public async Task<IReadOnlyList<CatalogItemDto>> GetMenuAsync(Guid restaurantId, CancellationToken ct)
    {
        var items = await _db.CatalogItems.AsNoTracking().Include(i => i.Options)
            .Where(i => i.RestaurantId == restaurantId && i.Kind == CatalogItemKind.Food && i.IsAvailable)
            .OrderBy(i => i.Category).ThenBy(i => i.Name).ToListAsync(ct);
        return items.Select(ToDto).ToList();
    }

    public async Task<IReadOnlyList<CatalogItemDto>> SearchProductsAsync(string? query, CancellationToken ct)
    {
        var q = _db.CatalogItems.AsNoTracking().Include(i => i.Options).Where(i => i.Kind == CatalogItemKind.Product && i.IsAvailable);
        if (!string.IsNullOrWhiteSpace(query))
        {
            var s = query.Trim();
            q = q.Where(i => i.Name.Contains(s) || i.Category.Contains(s));
        }
        return (await q.OrderBy(i => i.Name).Take(25).ToListAsync(ct)).Select(ToDto).ToList();
    }

    public async Task<Result<CatalogItemDto>> GetItemAsync(Guid id, CancellationToken ct)
    {
        var i = await _db.CatalogItems.AsNoTracking().Include(x => x.Options).FirstOrDefaultAsync(x => x.Id == id, ct);
        return i == null ? Result<CatalogItemDto>.Fail(ErrorCodes.NotFound, "Item not found.") : Result<CatalogItemDto>.Ok(ToDto(i));
    }

    public async Task<Result<DeliveryOptionsDto>> GetDeliveryOptionsAsync(Guid restaurantId, string? postalCode, CancellationToken ct)
    {
        var r = await _db.Restaurants.AsNoTracking().FirstOrDefaultAsync(x => x.Id == restaurantId && x.IsActive, ct);
        if (r == null) return Result<DeliveryOptionsDto>.Fail(ErrorCodes.NotFound, "Restaurant not found.");
        var covered = OrderRules.IsCovered(r, postalCode);
        string? note = !r.AcceptsDelivery ? "This restaurant does not offer delivery."
            : string.IsNullOrWhiteSpace(postalCode) ? "Provide a postal code to check delivery coverage."
            : covered ? null : "That address is outside the delivery area.";
        return Result<DeliveryOptionsDto>.Ok(new DeliveryOptionsDto(r.Id, r.AcceptsPickup, r.AcceptsDelivery, covered,
            r.DeliveryFee, r.MinimumOrder, r.PrepMinutes + (r.AcceptsDelivery ? 20 : 0), note));
    }

    internal static CatalogItemDto ToDto(CatalogItem i) => new(i.Id, i.Kind.ToString().ToUpperInvariant(), i.RestaurantId, i.Name, i.Category,
        i.Description, i.UnitPrice, i.IsAvailable && (i.StockQuantity == null || i.StockQuantity > 0), i.StockQuantity,
        i.Options.Where(o => o.IsAvailable).Select(o => new OptionDto(o.Id, o.Name, o.Kind.ToString().ToUpperInvariant(), o.PriceDelta)).ToList());
}
