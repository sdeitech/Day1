using Microsoft.Extensions.Options;
using OrderBookingAgent.Application.Abstractions;
using OrderBookingAgent.Application.Common;
using OrderBookingAgent.Application.DTOs;
using OrderBookingAgent.Application.Options;
using OrderBookingAgent.Application.Sessions;
using OrderBookingAgent.Application.Validation;
using OrderBookingAgent.Domain.Common;
using OrderBookingAgent.Domain.Entities;
using OrderBookingAgent.Domain.Enums;

namespace OrderBookingAgent.Application.Services;

public sealed record CreateDraftRequest(IReadOnlyList<OrderItemRequest> Items, CustomerInfoInput? Customer = null, AddressDto? Address = null);

/// <summary>
/// <paramref name="SetItems"/> sets the absolute quantity per product (0 removes the product);
/// <paramref name="RemoveProductIds"/> removes products.
/// </summary>
public sealed record UpdateDraftRequest(
    IReadOnlyList<OrderItemRequest>? SetItems = null,
    IReadOnlyList<int>? RemoveProductIds = null,
    CustomerInfoInput? Customer = null,
    AddressDto? Address = null);

/// <summary>
/// Owns the draft order lifecycle (create, update, summarise) and the session workflow state.
/// Every price on a draft is computed by <see cref="PricingService"/> from the live catalog.
/// </summary>
public sealed class DraftOrderService(
    IProductRepository products,
    IOrderRepository orders,
    IUnitOfWork unitOfWork,
    SessionService sessions,
    PricingService pricing,
    IClock clock,
    IOptions<CommerceOptions> options)
{
    private readonly CommerceOptions _options = options.Value;

    public async Task<ServiceResult<PriceBreakdownDto>> CalculateTotalAsync(IReadOnlyList<OrderItemRequest>? items, CancellationToken ct = default)
    {
        var resolved = await ResolveItemsAsync(items, ct);
        return resolved.Succeeded
            ? ServiceResult<PriceBreakdownDto>.Success(pricing.Calculate(resolved.Data!))
            : ServiceResult<PriceBreakdownDto>.Failure(resolved.Error!);
    }

    public async Task<ServiceResult<DraftOrderResultDto>> CreateDraftAsync(string sessionId, CreateDraftRequest request, CancellationToken ct = default)
    {
        var session = await sessions.GetAsync(sessionId, ct);
        if (session is null) return Fail(ErrorCodes.SessionNotFound, "Session not found.");

        var existing = await GetActiveDraftAsync(session, ct);
        if (existing is not null)
        {
            return Fail(ErrorCodes.DraftAlreadyExists,
                $"An active draft order already exists for this conversation (version {existing.Version}). Use UpdateDraftOrder to change it or CancelOrder to discard it.");
        }

        var resolved = await ResolveItemsAsync(request.Items, ct);
        if (!resolved.Succeeded) return ServiceResult<DraftOrderResultDto>.Failure(resolved.Error!);

        var customerErrors = InputValidator.ValidateCustomer(request.Customer);
        AddressDto? address = null;
        if (request.Address is not null)
        {
            var addressResult = InputValidator.ValidateAddress(request.Address, _options);
            if (!addressResult.IsValid) customerErrors = [.. customerErrors, .. addressResult.Errors];
            address = addressResult.NormalizedAddress;
        }

        if (customerErrors.Count > 0) return Fail(ErrorCodes.ValidationFailed, "Some customer details are invalid.", customerErrors);

        var now = clock.UtcNow;
        var order = new Order(Guid.NewGuid(), sessionId, pricing.Currency, now);
        ApplyPricing(order, resolved.Data!, now);

        // Merge: explicit input wins, otherwise remember what the session already knows.
        order.SetCustomer(session.VerifiedCustomerId,
            request.Customer?.Name?.Trim() ?? session.CustomerName,
            request.Customer?.Email ?? session.CustomerEmail,
            InputValidator.NormalizePhone(request.Customer?.Phone) ?? session.CustomerPhone,
            now);
        var effectiveAddress = address ?? session.DeliveryAddress;
        if (effectiveAddress is not null) order.SetDeliveryAddress(effectiveAddress.ToDomain(), now);

        await orders.AddAsync(order, ct);
        await unitOfWork.SaveChangesAsync(ct);

        SyncSession(session, order);
        await sessions.SaveAsync(session, ct);
        return ServiceResult<DraftOrderResultDto>.Success(BuildResult(order, awaitingConfirmation: false));
    }

    public async Task<ServiceResult<DraftOrderResultDto>> UpdateDraftAsync(string sessionId, UpdateDraftRequest request, CancellationToken ct = default)
    {
        var session = await sessions.GetAsync(sessionId, ct);
        if (session is null) return Fail(ErrorCodes.SessionNotFound, "Session not found.");

        var order = await GetActiveDraftAsync(session, ct);
        if (order is null) return Fail(ErrorCodes.DraftNotFound, "There is no active draft order. Create one with CreateDraftOrder first.");

        var now = clock.UtcNow;
        var errors = InputValidator.ValidateCustomer(request.Customer).ToList();
        AddressDto? address = null;
        if (request.Address is not null)
        {
            var addressResult = InputValidator.ValidateAddress(request.Address, _options);
            errors.AddRange(addressResult.Errors);
            address = addressResult.NormalizedAddress;
        }

        if (errors.Count > 0) return Fail(ErrorCodes.ValidationFailed, "Some details are invalid.", errors);

        var itemsChanged = request.SetItems is { Count: > 0 } || request.RemoveProductIds is { Count: > 0 };
        if (itemsChanged)
        {
            var quantities = order.Lines.ToDictionary(l => l.ProductId, l => l.Quantity);
            foreach (var item in request.SetItems ?? [])
            {
                if (item.Quantity < 0) return Fail(ErrorCodes.InvalidQuantity, "Quantity cannot be negative.");
                if (item.Quantity == 0) quantities.Remove(item.ProductId);
                else quantities[item.ProductId] = item.Quantity;
            }

            foreach (var id in request.RemoveProductIds ?? []) quantities.Remove(id);

            if (quantities.Count == 0)
            {
                return Fail(ErrorCodes.EmptyOrder, "An order must contain at least one item. Use CancelOrder to discard the draft instead.");
            }

            var resolved = await ResolveItemsAsync(quantities.Select(kv => new OrderItemRequest(kv.Key, kv.Value)).ToList(), ct);
            if (!resolved.Succeeded) return ServiceResult<DraftOrderResultDto>.Failure(resolved.Error!);
            ApplyPricing(order, resolved.Data!, now);
        }

        var customer = request.Customer;
        if (customer is not null && (customer.Name is not null || customer.Email is not null || customer.Phone is not null))
        {
            order.SetCustomer(null, customer.Name?.Trim(), customer.Email, InputValidator.NormalizePhone(customer.Phone), now);
        }

        if (address is not null) order.SetDeliveryAddress(address.ToDomain(), now);

        await unitOfWork.SaveChangesAsync(ct);

        // Any edit invalidates a previously shown summary and any pending approval.
        session.PendingConfirmation = null;
        session.ConfirmationGrant = null;
        SyncSession(session, order);
        await sessions.SaveAsync(session, ct);
        return ServiceResult<DraftOrderResultDto>.Success(BuildResult(order, awaitingConfirmation: false));
    }

    /// <summary>
    /// Re-prices the draft against the live catalog and, when complete, moves it to AwaitingConfirmation, binding the
    /// pending confirmation to the exact version that is being shown to the customer.
    /// </summary>
    public async Task<ServiceResult<DraftOrderResultDto>> GetSummaryAsync(string sessionId, bool requestConfirmation, CancellationToken ct = default)
    {
        var session = await sessions.GetAsync(sessionId, ct);
        if (session is null) return Fail(ErrorCodes.SessionNotFound, "Session not found.");

        var order = await GetActiveDraftAsync(session, ct);
        if (order is null) return Fail(ErrorCodes.DraftNotFound, "There is no active draft order.");

        var now = clock.UtcNow;
        var resolved = await ResolveItemsAsync(order.Lines.Select(l => new OrderItemRequest(l.ProductId, l.Quantity)).ToList(), ct);
        if (!resolved.Succeeded) return ServiceResult<DraftOrderResultDto>.Failure(resolved.Error!);

        var repriced = pricing.Calculate(resolved.Data!);
        if (repriced.GrandTotal != order.GrandTotal || repriced.Lines.Any(l => order.Lines.All(x => x.ProductId != l.ProductId || x.UnitPrice != l.UnitPrice)))
        {
            ApplyPricing(order, resolved.Data!, now);
        }

        var awaiting = false;
        if (requestConfirmation && order.MissingFields().Count == 0)
        {
            order.MarkAwaitingConfirmation(now);
            awaiting = true;
        }

        await unitOfWork.SaveChangesAsync(ct);

        session.ConfirmationGrant = null;
        session.PendingConfirmation = awaiting
            ? new PendingConfirmation { OrderId = order.Id, Version = order.Version, GrandTotal = order.GrandTotal, PresentedAtUtc = now }
            : null;
        SyncSession(session, order);
        await sessions.SaveAsync(session, ct);
        return ServiceResult<DraftOrderResultDto>.Success(BuildResult(order, awaiting));
    }

    public async Task<OrderSummaryDto?> GetCurrentDraftSummaryAsync(AgentSessionState session, CancellationToken ct = default)
    {
        var order = await GetActiveDraftAsync(session, ct);
        return order?.ToSummary();
    }

    internal async Task<Order?> GetActiveDraftAsync(AgentSessionState session, CancellationToken ct)
    {
        if (session.DraftOrderId is null) return null;
        var order = await orders.GetByIdAsync(session.DraftOrderId.Value, ct);
        return order is not null && order.SessionId == session.SessionId && order.IsEditable ? order : null;
    }

    /// <summary>Validates and resolves requested items against the live catalog (existence, status, quantity, stock).</summary>
    internal async Task<ServiceResult<IReadOnlyList<PricingLineInput>>> ResolveItemsAsync(IReadOnlyList<OrderItemRequest>? items, CancellationToken ct)
    {
        if (items is null || items.Count == 0)
        {
            return ServiceResult<IReadOnlyList<PricingLineInput>>.Failure(ErrorCodes.EmptyOrder, "At least one item is required.");
        }

        var merged = items.GroupBy(i => i.ProductId).Select(g => new OrderItemRequest(g.Key, g.Sum(i => i.Quantity))).ToList();
        if (merged.Count > _options.MaxLinesPerOrder)
        {
            return ServiceResult<IReadOnlyList<PricingLineInput>>.Failure(ErrorCodes.TooManyLines, $"An order can contain at most {_options.MaxLinesPerOrder} different products.");
        }

        var catalog = (await products.GetByIdsAsync(merged.Select(m => m.ProductId), refresh: false, ct)).ToDictionary(p => p.Id);
        var result = new List<PricingLineInput>();
        var errors = new List<string>();
        string? code = null;

        foreach (var item in merged)
        {
            var qtyErrors = InputValidator.ValidateQuantity(item.Quantity, _options.MaxQuantityPerLine);
            if (qtyErrors.Count > 0)
            {
                code ??= ErrorCodes.InvalidQuantity;
                errors.Add($"Product {item.ProductId}: {qtyErrors[0]}");
                continue;
            }

            if (!catalog.TryGetValue(item.ProductId, out var product))
            {
                code ??= ErrorCodes.ProductNotFound;
                errors.Add($"Product {item.ProductId} does not exist.");
                continue;
            }

            if (!product.IsOrderable)
            {
                code ??= ErrorCodes.ProductNotAvailable;
                errors.Add($"{product.Name} is {product.Status.ToString().ToLowerInvariant()} and cannot be ordered.");
                continue;
            }

            if (!product.HasStock(item.Quantity))
            {
                code ??= ErrorCodes.InsufficientStock;
                errors.Add($"Only {product.AvailableQuantity} unit(s) of {product.Name} are available; {item.Quantity} requested.");
                continue;
            }

            result.Add(new PricingLineInput(product, item.Quantity));
        }

        return errors.Count > 0
            ? ServiceResult<IReadOnlyList<PricingLineInput>>.Failure(code!, string.Join(" ", errors), errors)
            : ServiceResult<IReadOnlyList<PricingLineInput>>.Success(result);
    }

    internal void ApplyPricing(Order order, IReadOnlyList<PricingLineInput> inputs, DateTime now)
    {
        var breakdown = pricing.Calculate(inputs);
        var lines = breakdown.Lines.Select(l => new OrderLine(Guid.NewGuid(), l.ProductId, l.Sku, l.ProductName, l.UnitPrice,
            l.Quantity, l.DiscountPercent, l.LineDiscount, l.LineTotal));
        order.ReplaceLines(lines, breakdown.Subtotal, breakdown.DiscountTotal, breakdown.TaxAmount, breakdown.DeliveryCharge, breakdown.GrandTotal, now);
    }

    internal static void SyncSession(AgentSessionState session, Order order)
    {
        session.DraftOrderId = order.Id;
        session.DraftVersion = order.Version;
        session.SelectedItems = order.Lines.Select(l => new SelectedItem
        {
            ProductId = l.ProductId, Sku = l.Sku, Name = l.ProductName, Quantity = l.Quantity, UnitPrice = l.UnitPrice
        }).ToList();
        session.CustomerName = order.CustomerName ?? session.CustomerName;
        session.CustomerEmail = order.CustomerEmail ?? session.CustomerEmail;
        session.CustomerPhone = order.CustomerPhone ?? session.CustomerPhone;
        session.DeliveryAddress = order.DeliveryAddress.ToDto() ?? session.DeliveryAddress;
        session.WorkflowState = order.Status switch
        {
            OrderStatus.AwaitingConfirmation => WorkflowState.AwaitingConfirmation,
            OrderStatus.Cancelled => WorkflowState.Cancelled,
            _ when OrderStatusMachineHelper.IsBooked(order.Status) => WorkflowState.Confirmed,
            _ => order.MissingFields().Count == 0 ? WorkflowState.ReadyForReview : WorkflowState.CollectingDetails
        };
    }

    private static DraftOrderResultDto BuildResult(Order order, bool awaitingConfirmation)
    {
        var missing = order.MissingFields();
        var next = awaitingConfirmation
            ? "Show this summary to the customer and ask them to explicitly confirm (e.g. reply 'yes, confirm') or press Confirm Order."
            : missing.Count > 0
                ? $"Ask the customer for: {string.Join(", ", missing)}. Then call UpdateDraftOrder."
                : "All details collected. Call GetOrderSummary to present the final summary and request confirmation.";
        return new DraftOrderResultDto(order.ToSummary(), missing, missing.Count == 0, awaitingConfirmation, next);
    }

    private static ServiceResult<DraftOrderResultDto> Fail(string code, string message, IReadOnlyList<string>? details = null) =>
        ServiceResult<DraftOrderResultDto>.Failure(code, message, details);
}

internal static class OrderStatusMachineHelper
{
    public static bool IsBooked(OrderStatus status) => Domain.Rules.OrderStatusMachine.IsBooked(status);
}

internal static class DomainErrorMapper
{
    public static ServiceError ToError(this DomainException ex) => new(ex.Code, ex.Message);
}
