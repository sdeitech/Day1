using BookingAgent.Application.Abstractions;
using BookingAgent.Application.Common;
using BookingAgent.Application.Contracts;
using BookingAgent.Domain.Entities;
using BookingAgent.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace BookingAgent.Application.Services;

public class OrderService
{
    private readonly IAppDbContext _db;
    private readonly IClock _clock;
    private readonly BusinessOptions _opt;
    private readonly PricingService _pricing;
    private readonly IPaymentGateway _payments;
    private readonly IdempotencyService _idem;
    private readonly INotificationService _notify;

    public OrderService(IAppDbContext db, IClock clock, IOptions<BusinessOptions> opt, PricingService pricing, IPaymentGateway payments,
        IdempotencyService idem, INotificationService notify)
    { _db = db; _clock = clock; _opt = opt.Value; _pricing = pricing; _payments = payments; _idem = idem; _notify = notify; }

    public Task<Result<PricedOrder>> QuoteAsync(OrderRequest req, CancellationToken ct) => _pricing.PriceAsync(req, ct);

    /// <summary>Places the order inside a caller-owned transaction. Stock is claimed atomically.</summary>
    public async Task<Result<OrderDto>> PlaceCoreAsync(UserContext ctx, OrderRequest req, string idempotencyKey, Action<string>? onPaymentAuthorized, CancellationToken ct)
    {
        var priced = await _pricing.PriceAsync(req, ct);
        if (!priced.IsSuccess) return Result<OrderDto>.From(priced.Error!);
        var p = priced.Value!;

        foreach (var l in p.Lines.Where(l => l.Item.StockQuantity != null))
        {
            var qty = l.Quantity; var id = l.Item.Id;
            // Conditional atomic decrement: loses the race gracefully instead of overselling.
            var rows = await _db.CatalogItems.Where(i => i.Id == id && i.StockQuantity >= qty)
                .ExecuteUpdateAsync(s => s.SetProperty(i => i.StockQuantity, i => i.StockQuantity - qty), ct);
            if (rows == 0) return Result<OrderDto>.Fail(ErrorCodes.Unavailable, $"“{l.Item.Name}” just went out of stock.");
        }

        var order = new Order
        {
            Reference = Refs.New("ORD"), UserId = ctx.UserId, Kind = req.Kind, RestaurantId = req.RestaurantId,
            Status = OrderStatus.Confirmed, Fulfillment = req.Fulfillment,
            DeliveryAddress = req.Fulfillment == FulfillmentType.Delivery ? req.DeliveryAddress?.Trim() : null,
            DeliveryPostalCode = req.Fulfillment == FulfillmentType.Delivery ? req.DeliveryPostalCode?.Trim() : null,
            ScheduledForUtc = p.ScheduledUtc, PaymentMethod = req.PaymentMethod, PaymentStatus = PaymentStatus.Pending,
            Subtotal = p.Quote.Subtotal, Discount = p.Quote.Discount, DeliveryFee = p.Quote.DeliveryFee, Tax = p.Quote.Tax, Total = p.Quote.Total,
            Currency = p.Quote.Currency, SpecialInstructions = req.SpecialInstructions?.Trim(),
            EstimatedReadyUtc = p.ScheduledUtc ?? _clock.UtcNow.AddMinutes(p.Quote.EstimatedMinutes),
            Restaurant = p.Restaurant,
        };
        foreach (var l in p.Lines)
            order.Items.Add(new OrderItem { CatalogItemId = l.Item.Id, Name = l.Item.Name, UnitPrice = l.UnitPrice, Quantity = l.Quantity, OptionsText = l.OptionsText, LineTotal = Math.Round(l.UnitPrice * l.Quantity, 2) });

        if (req.PaymentMethod != PaymentMethod.CashOnDelivery)
        {
            var pay = await _payments.AuthorizeAsync(ctx.UserId, order.Total, order.Currency, $"{idempotencyKey}:{order.Reference}", ct);
            if (!pay.Success) return Result<OrderDto>.Fail(ErrorCodes.PaymentFailed, pay.FailureReason ?? "The payment could not be processed.");
            order.PaymentStatus = PaymentStatus.Authorized; order.PaymentReference = pay.Reference;
            onPaymentAuthorized?.Invoke(pay.Reference!);
        }

        _db.Orders.Add(order);
        _db.AuditLogs.Add(new AuditLog { UserId = ctx.UserId, Action = "ORDER_PLACED", EntityType = "Order", EntityId = order.Id.ToString(), Source = "Backend", Detail = order.Reference });
        await _db.SaveChangesAsync(ct);
        return Result<OrderDto>.Ok(ToDto(order));
    }

    public async Task<Result<OrderDto>> CancelCoreAsync(UserContext ctx, Guid orderId, CancellationToken ct)
    {
        var o = await _db.Orders.Include(x => x.Items).Include(x => x.Restaurant).FirstOrDefaultAsync(x => x.Id == orderId, ct);
        if (o == null || !ctx.CanAccess(o.UserId)) return Result<OrderDto>.Fail(ErrorCodes.NotFound, "Order not found.");
        if (o.Status == OrderStatus.Cancelled) return Result<OrderDto>.Ok(ToDto(o));
        if (o.Status is not (OrderStatus.Pending or OrderStatus.Confirmed))
            return Result<OrderDto>.Fail(ErrorCodes.Conflict, "This order is already being prepared or delivered and can't be cancelled here. Please contact support.");

        foreach (var it in o.Items)
        {
            var qty = it.Quantity; var id = it.CatalogItemId;
            await _db.CatalogItems.Where(i => i.Id == id && i.StockQuantity != null)
                .ExecuteUpdateAsync(s => s.SetProperty(i => i.StockQuantity, i => i.StockQuantity + qty), ct);
        }
        if (o.PaymentStatus is PaymentStatus.Authorized or PaymentStatus.Paid && o.PaymentReference != null)
        {
            var refund = await _payments.RefundAsync(o.PaymentReference, o.Total, ct);
            if (!refund.Success) return Result<OrderDto>.Fail(ErrorCodes.PaymentFailed, "The refund could not be processed. Please contact support.");
            o.PaymentStatus = PaymentStatus.Refunded;
        }
        o.Status = OrderStatus.Cancelled; o.UpdatedAtUtc = _clock.UtcNow;
        _db.AuditLogs.Add(new AuditLog { UserId = ctx.UserId, Action = "ORDER_CANCELLED", EntityType = "Order", EntityId = o.Id.ToString(), Source = "Backend", Detail = o.Reference });
        await _db.SaveChangesAsync(ct);
        return Result<OrderDto>.Ok(ToDto(o));
    }

    public async Task<Result<OrderDto>> PlaceAsync(UserContext ctx, OrderRequest req, string? idempotencyKey, CancellationToken ct)
    {
        var key = string.IsNullOrWhiteSpace(idempotencyKey) ? Guid.NewGuid().ToString("N") : idempotencyKey;
        var hash = Refs.Hash(System.Text.Json.JsonSerializer.Serialize(req));
        var hit = await _idem.CheckAsync(ctx.UserId, "order", idempotencyKey, hash, ct);
        if (hit.Mismatch) return Result<OrderDto>.Fail(ErrorCodes.Conflict, "This Idempotency-Key was already used with a different request.");
        if (hit.Exists && Guid.TryParse(hit.ResultId, out var existing)) return await GetAsync(ctx, existing, ct);

        string? paymentRef = null;
        var result = await TxRunner.RunAsync(_db, async () =>
        {
            var r = await PlaceCoreAsync(ctx, req, key, pr => paymentRef = pr, ct);
            if (r.IsSuccess) { _idem.Record(ctx.UserId, "order", idempotencyKey, hash, r.Value!.Id.ToString(), r.Value.Reference); await _db.SaveChangesAsync(ct); }
            return r;
        }, () => paymentRef == null ? Task.CompletedTask : _payments.RefundAsync(paymentRef, 0, ct), ct);
        if (result.IsSuccess) await _notify.NotifyAsync(ctx.UserId, "Order confirmed", $"Order {result.Value!.Reference} is confirmed. Total {result.Value.Total:0.00} {result.Value.Currency}.", ct);
        return result;
    }

    public Task<Result<OrderDto>> CancelAsync(UserContext ctx, Guid id, CancellationToken ct) =>
        TxRunner.RunAsync(_db, () => CancelCoreAsync(ctx, id, ct), null, ct);

    public async Task<IReadOnlyList<OrderDto>> ListAsync(UserContext ctx, bool all, CancellationToken ct)
    {
        var q = _db.Orders.AsNoTracking().Include(o => o.Items).Include(o => o.Restaurant).AsQueryable();
        if (!(all && ctx.IsStaff)) q = q.Where(o => o.UserId == ctx.UserId);
        return (await q.OrderByDescending(o => o.CreatedAtUtc).Take(100).ToListAsync(ct)).Select(ToDto).ToList();
    }

    /// <summary>Lookup by id or by human reference (ORD-XXXXXXXX).</summary>
    public async Task<Result<OrderDto>> GetAsync(UserContext ctx, Guid id, CancellationToken ct)
    {
        var o = await _db.Orders.AsNoTracking().Include(x => x.Items).Include(x => x.Restaurant).FirstOrDefaultAsync(x => x.Id == id, ct);
        return o == null || !ctx.CanAccess(o.UserId) ? Result<OrderDto>.Fail(ErrorCodes.NotFound, "Order not found.") : Result<OrderDto>.Ok(ToDto(o));
    }

    public async Task<Result<OrderDto>> GetByReferenceAsync(UserContext ctx, string reference, CancellationToken ct)
    {
        var o = await _db.Orders.AsNoTracking().Include(x => x.Items).Include(x => x.Restaurant)
            .FirstOrDefaultAsync(x => x.Reference == reference.Trim().ToUpperInvariant(), ct);
        return o == null || !ctx.CanAccess(o.UserId) ? Result<OrderDto>.Fail(ErrorCodes.NotFound, "Order not found.") : Result<OrderDto>.Ok(ToDto(o));
    }

    public async Task<Result<OrderDto>> UpdateStatusAsync(UserContext ctx, Guid id, OrderStatus status, CancellationToken ct)
    {
        if (!ctx.IsStaff) return Result<OrderDto>.Fail(ErrorCodes.Forbidden, "Only staff can update order status.");
        var o = await _db.Orders.Include(x => x.Items).Include(x => x.Restaurant).FirstOrDefaultAsync(x => x.Id == id, ct);
        if (o == null) return Result<OrderDto>.Fail(ErrorCodes.NotFound, "Order not found.");
        if (o.Status is OrderStatus.Cancelled or OrderStatus.Delivered || status == OrderStatus.Cancelled)
            return Result<OrderDto>.Fail(ErrorCodes.Conflict, "Invalid status transition.");
        o.Status = status; o.UpdatedAtUtc = _clock.UtcNow;
        if (status == OrderStatus.Delivered && o.PaymentStatus == PaymentStatus.Authorized) o.PaymentStatus = PaymentStatus.Paid;
        await _db.SaveChangesAsync(ct);
        await _notify.NotifyAsync(o.UserId, "Order update", $"Order {o.Reference} is now {status}.", ct);
        return Result<OrderDto>.Ok(ToDto(o));
    }

    public static OrderDto ToDto(Order o) => new(o.Id, o.Reference, o.Kind.ToString().ToUpperInvariant(), o.Restaurant?.Name, o.Status.ToString().ToUpperInvariant(),
        o.Fulfillment.ToString().ToUpperInvariant(), o.DeliveryAddress, o.CreatedAtUtc, o.EstimatedReadyUtc, o.PaymentMethod.ToString().ToUpperInvariant(),
        o.PaymentStatus.ToString().ToUpperInvariant(), o.Subtotal, o.Discount, o.DeliveryFee, o.Tax, o.Total, o.Currency,
        o.Items.Select(i => new QuoteLineDto(i.CatalogItemId, i.Name, i.Quantity, i.UnitPrice, i.OptionsText, i.LineTotal)).ToList());
}
