using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using OrderBookingAgent.Application.Abstractions;
using OrderBookingAgent.Application.Common;
using OrderBookingAgent.Application.DTOs;
using OrderBookingAgent.Application.Options;
using OrderBookingAgent.Application.Sessions;
using OrderBookingAgent.Domain.Common;
using OrderBookingAgent.Domain.Entities;
using OrderBookingAgent.Domain.Enums;
using OrderBookingAgent.Domain.Rules;

namespace OrderBookingAgent.Application.Services;

/// <summary>
/// The only component that can book or cancel an order. Enforces, deterministically and independently of the LLM:
/// explicit customer confirmation bound to the exact draft version, revalidation of live price and stock,
/// idempotency / duplicate prevention, and atomic stock reservation + order persistence.
/// </summary>
public sealed class OrderBookingService(
    IOrderRepository orders,
    IProductRepository products,
    ICustomerRepository customers,
    IUnitOfWork unitOfWork,
    SessionService sessions,
    DraftOrderService drafts,
    BookingLock bookingLock,
    IOrderNumberGenerator orderNumbers,
    IClock clock,
    IOptions<CommerceOptions> options,
    ILogger<OrderBookingService> logger)
{
    private readonly CommerceOptions _options = options.Value;

    public async Task<ServiceResult<ConfirmOrderResultDto>> ConfirmAsync(ConfirmOrderCommand command, CancellationToken ct = default)
    {
        using var _ = await bookingLock.AcquireAsync(ct);

        var session = await sessions.GetAsync(command.SessionId, ct);
        if (session is null) return Fail(ErrorCodes.SessionNotFound, "Session not found.");

        var orderId = command.OrderId ?? session.DraftOrderId ?? session.LastOrderId;
        if (orderId is null) return Fail(ErrorCodes.DraftNotFound, "There is no draft order to confirm.");

        var order = await orders.GetByIdAsync(orderId.Value, ct);
        if (order is null || order.SessionId != command.SessionId)
        {
            // Same response for "missing" and "belongs to another session" to avoid leaking other customers' orders.
            return Fail(ErrorCodes.OrderNotFound, "Order not found in this conversation.");
        }

        // Idempotency: an already-booked draft (or a replayed idempotency key) returns the original booking, never a second one.
        if (OrderStatusMachine.IsBooked(order.Status))
        {
            logger.LogInformation("Duplicate confirmation ignored for order {OrderNumber}", order.OrderNumber);
            return Success(order, wasAlreadyConfirmed: true);
        }

        if (!string.IsNullOrWhiteSpace(command.IdempotencyKey))
        {
            var replay = await orders.GetByIdempotencyKeyAsync(command.IdempotencyKey, ct);
            if (replay is not null)
            {
                return replay.SessionId == command.SessionId
                    ? Success(replay, wasAlreadyConfirmed: true)
                    : Fail(ErrorCodes.DuplicateOrder, "This idempotency key has already been used.");
            }
        }

        if (order.Status == OrderStatus.Cancelled) return Fail(ErrorCodes.OrderCancelled, "This order was cancelled and cannot be confirmed.");

        // 1. Explicit confirmation, bound to an exact version.
        int confirmedVersion;
        if (command.Channel == ConfirmationChannel.AgentTool)
        {
            var grant = session.ConfirmationGrant;
            var expired = grant is not null && (clock.UtcNow - grant.GrantedAtUtc).TotalSeconds > _options.ConfirmationValiditySeconds;
            if (grant is null || grant.OrderId != order.Id || expired)
            {
                logger.LogWarning("Agent attempted ConfirmOrder without a valid customer confirmation for session {SessionId}", command.SessionId);
                return Fail(ErrorCodes.ConfirmationRequired,
                    "The customer has not explicitly confirmed this order. Present the summary and ask the customer to reply 'yes, confirm' or press Confirm Order.");
            }

            confirmedVersion = grant.Version;
        }
        else
        {
            if (command.ExpectedVersion is null) return Fail(ErrorCodes.ValidationFailed, "draftVersion is required to confirm.");
            confirmedVersion = command.ExpectedVersion.Value;
        }

        if (confirmedVersion != order.Version)
        {
            return Fail(ErrorCodes.VersionMismatch,
                $"The order changed after it was shown (confirmed version {confirmedVersion}, current version {order.Version}). Please review the updated summary and confirm again.");
        }

        // 2. The customer must have been shown this exact version.
        if (order.Status != OrderStatus.AwaitingConfirmation || session.PendingConfirmation?.OrderId != order.Id || session.PendingConfirmation.Version != order.Version)
        {
            return Fail(ErrorCodes.SummaryNotPresented, "The final order summary must be presented to the customer before booking.");
        }

        var missing = order.MissingFields();
        if (missing.Count > 0) return Fail(ErrorCodes.MissingInformation, $"Missing information: {string.Join(", ", missing)}.", missing);

        // 3. Duplicate-order heuristic: same customer, same items, booked moments ago.
        var duplicate = await FindRecentDuplicateAsync(order, ct);
        if (duplicate is not null)
        {
            return Fail(ErrorCodes.DuplicateOrder,
                $"An identical order ({duplicate.OrderNumber}) was placed by this customer within the last {_options.DuplicateOrderWindowMinutes} minute(s).");
        }

        // 4. Revalidate live price and stock (fresh from the store).
        var live = (await products.GetByIdsAsync(order.Lines.Select(l => l.ProductId), refresh: true, ct)).ToDictionary(p => p.Id);
        var stockErrors = new List<string>();
        var priceChanged = false;
        foreach (var line in order.Lines)
        {
            if (!live.TryGetValue(line.ProductId, out var product) || !product.IsOrderable)
            {
                stockErrors.Add($"{line.ProductName} is no longer available.");
                continue;
            }

            if (product.UnitPrice != line.UnitPrice) priceChanged = true;
            if (!product.HasStock(line.Quantity)) stockErrors.Add($"Only {product.AvailableQuantity} unit(s) of {product.Name} are available; {line.Quantity} requested.");
        }

        if (stockErrors.Count > 0)
        {
            return Fail(ErrorCodes.InsufficientStock, string.Join(" ", stockErrors), stockErrors);
        }

        var now = clock.UtcNow;
        if (priceChanged)
        {
            var reprice = await drafts.ResolveItemsAsync(order.Lines.Select(l => new OrderItemRequest(l.ProductId, l.Quantity)).ToList(), ct);
            if (!reprice.Succeeded) return Fail(reprice.Error!.Code, reprice.Error.Message);
            drafts.ApplyPricing(order, reprice.Data!, now);
            await unitOfWork.SaveChangesAsync(ct);
            session.PendingConfirmation = null;
            session.ConfirmationGrant = null;
            DraftOrderService.SyncSession(session, order);
            await sessions.SaveAsync(session, ct);
            return ServiceResult<ConfirmOrderResultDto>.Failure(
                new ServiceError(ErrorCodes.PriceChanged, "Prices changed since the summary was shown. The draft has been re-priced; please review and confirm again."),
                ToResult(order, false));
        }

        // 5. Atomic booking: reserve stock + upsert customer + confirm order, persisted in ONE SaveChanges.
        var idempotencyKey = string.IsNullOrWhiteSpace(command.IdempotencyKey) ? $"{order.Id:N}-v{order.Version}" : command.IdempotencyKey.Trim();
        try
        {
            foreach (var line in order.Lines) live[line.ProductId].ReserveStock(line.Quantity);

            var customer = await UpsertCustomerAsync(order, now, ct);
            order.LinkCustomer(customer.Id);
            order.Confirm(await NewOrderNumberAsync(now, ct), confirmedVersion, idempotencyKey, command.Channel.ToString(), now);
            await unitOfWork.SaveChangesAsync(ct);
        }
        catch (DomainException ex)
        {
            unitOfWork.DiscardChanges();
            logger.LogWarning("Booking rejected for session {SessionId}: {Code}", command.SessionId, ex.Code);
            return Fail(ex.Code, ex.Message);
        }
        catch (ConcurrencyConflictException)
        {
            unitOfWork.DiscardChanges();
            logger.LogWarning("Concurrency conflict while booking order {OrderId}", order.Id);
            return Fail(ErrorCodes.ConcurrencyConflict, "Inventory changed while booking. Please try confirming again.");
        }

        session.WorkflowState = WorkflowState.Confirmed;
        session.LastOrderId = order.Id;
        session.DraftOrderId = null;
        session.DraftVersion = null;
        session.PendingConfirmation = null;
        session.ConfirmationGrant = null;
        session.SelectedItems = [];
        session.VerifiedCustomerId ??= order.CustomerId;
        session.ConfirmedOrderNumbers.Add(order.OrderNumber!);
        await sessions.SaveAsync(session, ct);

        logger.LogInformation("Order {OrderNumber} booked for session {SessionId} via {Channel}; total {GrandTotal} {Currency}",
            order.OrderNumber, command.SessionId, command.Channel, order.GrandTotal, order.Currency);
        return Success(order, wasAlreadyConfirmed: false);
    }

    /// <summary>Cancels the active draft (no order number) or a booked order the session is allowed to access.</summary>
    public async Task<ServiceResult<OrderStatusDto>> CancelAsync(string sessionId, string? orderNumber, string? reason, CancellationToken ct = default)
    {
        using var _ = await bookingLock.AcquireAsync(ct);

        var session = await sessions.GetAsync(sessionId, ct);
        if (session is null) return ServiceResult<OrderStatusDto>.Failure(ErrorCodes.SessionNotFound, "Session not found.");

        Order? order;
        if (string.IsNullOrWhiteSpace(orderNumber))
        {
            order = await drafts.GetActiveDraftAsync(session, ct);
            if (order is null) return ServiceResult<OrderStatusDto>.Failure(ErrorCodes.DraftNotFound, "There is no active draft order to cancel.");
        }
        else
        {
            order = await orders.GetByOrderNumberAsync(orderNumber.Trim().ToUpperInvariant(), ct);
            if (order is null || !CanAccess(session, order)) return ServiceResult<OrderStatusDto>.Failure(ErrorCodes.OrderNotFound, "Order not found for this customer.");
        }

        if (!OrderStatusMachine.CanTransition(order.Status, OrderStatus.Cancelled))
        {
            return ServiceResult<OrderStatusDto>.Failure(ErrorCodes.InvalidStatusTransition, $"An order in status {order.Status} cannot be cancelled.");
        }

        var wasBooked = OrderStatusMachine.IsBooked(order.Status);
        var now = clock.UtcNow;
        try
        {
            if (wasBooked)
            {
                var live = (await products.GetByIdsAsync(order.Lines.Select(l => l.ProductId), refresh: true, ct)).ToDictionary(p => p.Id);
                foreach (var line in order.Lines)
                {
                    if (live.TryGetValue(line.ProductId, out var product)) product.ReleaseStock(line.Quantity);
                }
            }

            order.Cancel(reason, now);
            await unitOfWork.SaveChangesAsync(ct);
        }
        catch (Exception ex) when (ex is DomainException or ConcurrencyConflictException)
        {
            unitOfWork.DiscardChanges();
            return ServiceResult<OrderStatusDto>.Failure(ErrorCodes.ConcurrencyConflict, "The order could not be cancelled right now. Please try again.");
        }

        if (session.DraftOrderId == order.Id)
        {
            session.DraftOrderId = null;
            session.DraftVersion = null;
            session.PendingConfirmation = null;
            session.ConfirmationGrant = null;
            session.SelectedItems = [];
            session.WorkflowState = WorkflowState.Cancelled;
        }

        await sessions.SaveAsync(session, ct);
        logger.LogInformation("Order {OrderId} cancelled (wasBooked={WasBooked}) in session {SessionId}", order.Id, wasBooked, sessionId);
        return ServiceResult<OrderStatusDto>.Success(order.ToStatusDto());
    }

    public async Task<ServiceResult<OrderStatusDto>> GetStatusAsync(string sessionId, string? orderNumber, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(orderNumber) || orderNumber.Length > 40)
        {
            return ServiceResult<OrderStatusDto>.Failure(ErrorCodes.ValidationFailed, "A valid order number is required (e.g. ORD-20260101-ABC123).");
        }

        var session = await sessions.GetAsync(sessionId, ct);
        if (session is null) return ServiceResult<OrderStatusDto>.Failure(ErrorCodes.SessionNotFound, "Session not found.");

        var order = await orders.GetByOrderNumberAsync(orderNumber.Trim().ToUpperInvariant(), ct);
        return order is null || !CanAccess(session, order)
            ? ServiceResult<OrderStatusDto>.Failure(ErrorCodes.OrderNotFound, "Order not found for this customer.")
            : ServiceResult<OrderStatusDto>.Success(order.ToStatusDto());
    }

    public async Task<OrderSummaryDto?> GetOrderSummaryAsync(Guid orderId, string sessionId, CancellationToken ct = default)
    {
        var order = await orders.GetByIdAsync(orderId, ct);
        return order is not null && order.SessionId == sessionId ? order.ToSummary() : null;
    }

    /// <summary>A session may access orders it created, or orders of a customer it has verified (email + phone).</summary>
    private static bool CanAccess(AgentSessionState session, Order order) =>
        order.SessionId == session.SessionId || (session.VerifiedCustomerId is not null && order.CustomerId == session.VerifiedCustomerId);

    private async Task<Order?> FindRecentDuplicateAsync(Order order, CancellationToken ct)
    {
        if (_options.DuplicateOrderWindowMinutes <= 0 || string.IsNullOrWhiteSpace(order.CustomerEmail)) return null;
        var since = clock.UtcNow.AddMinutes(-_options.DuplicateOrderWindowMinutes);
        var fingerprint = Fingerprint(order);
        var recent = await orders.FindBookedSinceAsync(order.CustomerEmail, since, ct);
        return recent.FirstOrDefault(o => o.Id != order.Id && Fingerprint(o) == fingerprint);
    }

    private static string Fingerprint(Order order) =>
        string.Join('|', order.Lines.OrderBy(l => l.ProductId).Select(l => $"{l.ProductId}x{l.Quantity}"));

    private async Task<Customer> UpsertCustomerAsync(Order order, DateTime now, CancellationToken ct)
    {
        var existing = await customers.GetByEmailAsync(order.CustomerEmail!, ct);
        if (existing is not null)
        {
            existing.UpdateContact(order.CustomerName!, order.CustomerPhone!, order.DeliveryAddress);
            return existing;
        }

        var count = await customers.CountAsync(ct);
        var customer = new Customer(Guid.NewGuid(), $"CUST-{1001 + count}", order.CustomerName!, order.CustomerEmail!, order.CustomerPhone!, order.DeliveryAddress, now);
        await customers.AddAsync(customer, ct);
        return customer;
    }

    private async Task<string> NewOrderNumberAsync(DateTime now, CancellationToken ct)
    {
        for (var attempt = 0; attempt < 5; attempt++)
        {
            var candidate = orderNumbers.Generate(now);
            if (!await orders.OrderNumberExistsAsync(candidate, ct)) return candidate;
        }

        throw new DomainException(ErrorCodes.ConcurrencyConflict, "Could not allocate a unique order number.");
    }

    private static ConfirmOrderResultDto ToResult(Order order, bool wasAlreadyConfirmed) =>
        new(order.Id, order.OrderNumber ?? string.Empty, order.Status.ToString(), order.GrandTotal, order.Currency, wasAlreadyConfirmed, order.ToSummary());

    private static ServiceResult<ConfirmOrderResultDto> Success(Order order, bool wasAlreadyConfirmed) =>
        ServiceResult<ConfirmOrderResultDto>.Success(ToResult(order, wasAlreadyConfirmed));

    private static ServiceResult<ConfirmOrderResultDto> Fail(string code, string message, IReadOnlyList<string>? details = null) =>
        ServiceResult<ConfirmOrderResultDto>.Failure(code, message, details);
}
