using System.Security.Cryptography;
using System.Text;
using BookingAgent.Core.Common;
using BookingAgent.Core.Domain;
using BookingAgent.Core.Repositories;
using Microsoft.Extensions.Options;

namespace BookingAgent.Core.Services;

public sealed record FlowerQuote(Bouquet Bouquet, decimal ItemPrice, decimal DeliveryFee, decimal Total);

public interface IFlowerService
{
    decimal DeliveryFee { get; }
    Task<IReadOnlyList<Bouquet>> SearchAsync(string? query, decimal? maxPrice, CancellationToken ct);
    /// <summary>Validates stock and delivery date and prices the order from the catalog.</summary>
    Task<FlowerQuote> QuoteAsync(int bouquetId, DateOnly deliveryDate, CancellationToken ct);
    /// <summary>Places the order. <c>Created</c> is false when an identical order already existed.</summary>
    Task<(FlowerOrder Order, bool Created)> PlaceOrderAsync(
        string userId, int bouquetId, string recipient, string address, DateOnly deliveryDate,
        string cardMessage, decimal expectedTotal, CancellationToken ct);
    Task<IReadOnlyList<FlowerOrder>> ListAsync(string userId, CancellationToken ct);
}

public sealed class FlowerService(
    IBouquetRepository bouquets,
    IFlowerOrderRepository orders,
    IUnitOfWork unitOfWork,
    IOptions<FlowerShopOptions> options,
    TimeProvider time) : IFlowerService
{
    private readonly FlowerShopOptions _opt = options.Value;

    public decimal DeliveryFee => _opt.DeliveryFee;

    public Task<IReadOnlyList<Bouquet>> SearchAsync(string? query, decimal? maxPrice, CancellationToken ct)
        => bouquets.SearchAsync(query, maxPrice, ct);

    public async Task<FlowerQuote> QuoteAsync(int bouquetId, DateOnly deliveryDate, CancellationToken ct)
    {
        var today = DateOnly.FromDateTime(time.GetLocalNow().DateTime);
        if (deliveryDate < today)
            throw new BusinessRuleException("The delivery date is in the past.");
        if (deliveryDate > today.AddDays(_opt.MaxDeliveryDaysAhead))
            throw new BusinessRuleException($"We can only deliver up to {_opt.MaxDeliveryDaysAhead} days ahead.");

        var bouquet = await bouquets.GetAsync(bouquetId, ct) ?? throw new BusinessRuleException("Unknown bouquet.");
        if (!bouquet.InStock)
            throw new BusinessRuleException($"\"{bouquet.Name}\" is out of stock.");

        var total = bouquet.Price + _opt.DeliveryFee;
        if (total > _opt.MaxOrderTotal)
            throw new BusinessRuleException(
                $"Orders above {_opt.MaxOrderTotal:0.00} can't be placed here. Please choose something less expensive.");

        return new FlowerQuote(bouquet, bouquet.Price, _opt.DeliveryFee, total);
    }

    public async Task<(FlowerOrder, bool)> PlaceOrderAsync(
        string userId, int bouquetId, string recipient, string address, DateOnly deliveryDate,
        string cardMessage, decimal expectedTotal, CancellationToken ct)
    {
        var orderKey = BuildOrderKey(userId, bouquetId, recipient, address, deliveryDate);

        var existing = await orders.GetByKeyAsync(orderKey, ct);
        if (existing is not null)
            return (existing, false);

        var quote = await QuoteAsync(bouquetId, deliveryDate, ct);
        if (quote.Total != expectedTotal)
            throw new BusinessRuleException("The price changed since you were shown the summary. Please review it again.");

        var order = new FlowerOrder
        {
            UserId = userId,
            OrderKey = orderKey,
            OrderReference = "ORD-" + orderKey[..8],
            BouquetId = bouquetId,
            RecipientName = recipient,
            DeliveryAddress = address,
            DeliveryDate = deliveryDate,
            CardMessage = cardMessage,
            ItemPrice = quote.ItemPrice,
            DeliveryFee = quote.DeliveryFee,
            Total = quote.Total,
            CreatedUtc = time.GetUtcNow().UtcDateTime,
        };
        orders.Add(order);

        try
        {
            await unitOfWork.SaveChangesAsync(ct);
        }
        catch (DuplicateRecordException)
        {
            // A concurrent request stored the same order first: return it instead of buying twice.
            var winner = await orders.GetByKeyAsync(orderKey, ct)
                         ?? throw new BusinessRuleException("The order could not be confirmed. Nothing was charged; please try again.");
            return (winner, false);
        }

        return (order, true);
    }

    public Task<IReadOnlyList<FlowerOrder>> ListAsync(string userId, CancellationToken ct)
        => orders.ListByUserAsync(userId, ct);

    private static string BuildOrderKey(string userId, int bouquetId, string recipient, string address, DateOnly date)
    {
        var raw = $"{userId}|{bouquetId}|{recipient.Trim().ToLowerInvariant()}|{address.Trim().ToLowerInvariant()}|{date:yyyy-MM-dd}";
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw)));
    }
}
