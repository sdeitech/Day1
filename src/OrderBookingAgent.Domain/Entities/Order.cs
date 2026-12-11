using OrderBookingAgent.Domain.Common;
using OrderBookingAgent.Domain.Enums;
using OrderBookingAgent.Domain.Rules;
using OrderBookingAgent.Domain.ValueObjects;

namespace OrderBookingAgent.Domain.Entities;

/// <summary>
/// Order aggregate. Starts life as a draft bound to one agent session, carries a monotonically increasing
/// <see cref="Version"/> that changes on every edit, and only receives an <see cref="OrderNumber"/> when it is booked.
/// Customer confirmation is bound to a specific <see cref="Version"/>.
/// </summary>
public class Order
{
    private readonly List<OrderLine> _lines = [];

    private Order() { }

    public Order(Guid id, string sessionId, string currency, DateTime nowUtc)
    {
        Id = id;
        SessionId = sessionId;
        Currency = currency;
        Status = OrderStatus.Draft;
        Version = 1;
        CreatedAtUtc = nowUtc;
        UpdatedAtUtc = nowUtc;
    }

    public Guid Id { get; private set; }
    public string? OrderNumber { get; private set; }
    public string SessionId { get; private set; } = string.Empty;
    public Guid? CustomerId { get; private set; }
    public string? CustomerName { get; private set; }
    public string? CustomerEmail { get; private set; }
    public string? CustomerPhone { get; private set; }
    public DeliveryAddress? DeliveryAddress { get; private set; }
    public OrderStatus Status { get; private set; }
    public int Version { get; private set; }
    public string Currency { get; private set; } = "INR";
    public decimal Subtotal { get; private set; }
    public decimal DiscountTotal { get; private set; }
    public decimal TaxAmount { get; private set; }
    public decimal DeliveryCharge { get; private set; }
    public decimal GrandTotal { get; private set; }
    public string? IdempotencyKey { get; private set; }
    public int? ConfirmedVersion { get; private set; }
    public string? ConfirmationChannel { get; private set; }
    public string? CancellationReason { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }
    public DateTime UpdatedAtUtc { get; private set; }
    public DateTime? ConfirmedAtUtc { get; private set; }
    public DateTime? CancelledAtUtc { get; private set; }

    public IReadOnlyCollection<OrderLine> Lines => _lines.AsReadOnly();

    public bool IsEditable => OrderStatusMachine.IsEditable(Status);

    public void ReplaceLines(IEnumerable<OrderLine> lines, decimal subtotal, decimal discountTotal, decimal taxAmount,
        decimal deliveryCharge, decimal grandTotal, DateTime nowUtc)
    {
        EnsureEditable();
        _lines.Clear();
        _lines.AddRange(lines);
        Subtotal = subtotal;
        DiscountTotal = discountTotal;
        TaxAmount = taxAmount;
        DeliveryCharge = deliveryCharge;
        GrandTotal = grandTotal;
        Touch(nowUtc);
    }

    public void SetCustomer(Guid? customerId, string? name, string? email, string? phone, DateTime nowUtc)
    {
        EnsureEditable();
        CustomerId = customerId ?? CustomerId;
        CustomerName = name ?? CustomerName;
        CustomerEmail = email?.Trim().ToLowerInvariant() ?? CustomerEmail;
        CustomerPhone = phone ?? CustomerPhone;
        Touch(nowUtc);
    }

    public void LinkCustomer(Guid customerId) => CustomerId = customerId;

    public void SetDeliveryAddress(DeliveryAddress address, DateTime nowUtc)
    {
        EnsureEditable();
        DeliveryAddress = address;
        Touch(nowUtc);
    }

    /// <summary>The customer has been shown the summary of the current version and asked to confirm.</summary>
    public void MarkAwaitingConfirmation(DateTime nowUtc)
    {
        OrderStatusMachine.EnsureCanTransition(Status, OrderStatus.AwaitingConfirmation);
        Status = OrderStatus.AwaitingConfirmation;
        UpdatedAtUtc = nowUtc;
    }

    public void Confirm(string orderNumber, int confirmedVersion, string idempotencyKey, string channel, DateTime nowUtc)
    {
        if (Status != OrderStatus.AwaitingConfirmation)
        {
            throw new DomainException("SUMMARY_NOT_PRESENTED", "The order summary must be presented before the order can be confirmed.");
        }

        if (confirmedVersion != Version)
        {
            throw new DomainException("VERSION_MISMATCH", $"Confirmation was for version {confirmedVersion} but the draft is at version {Version}.");
        }

        if (_lines.Count == 0) throw new DomainException("EMPTY_ORDER", "An order must contain at least one item.");

        OrderStatusMachine.EnsureCanTransition(Status, OrderStatus.Confirmed);
        Status = OrderStatus.Confirmed;
        OrderNumber = orderNumber;
        ConfirmedVersion = confirmedVersion;
        IdempotencyKey = idempotencyKey;
        ConfirmationChannel = channel;
        ConfirmedAtUtc = nowUtc;
        UpdatedAtUtc = nowUtc;
    }

    public void Cancel(string? reason, DateTime nowUtc)
    {
        OrderStatusMachine.EnsureCanTransition(Status, OrderStatus.Cancelled);
        Status = OrderStatus.Cancelled;
        CancellationReason = string.IsNullOrWhiteSpace(reason) ? "Cancelled by customer" : reason.Trim();
        CancelledAtUtc = nowUtc;
        UpdatedAtUtc = nowUtc;
    }

    public void TransitionTo(OrderStatus target, DateTime nowUtc)
    {
        OrderStatusMachine.EnsureCanTransition(Status, target);
        Status = target;
        UpdatedAtUtc = nowUtc;
    }

    private void EnsureEditable()
    {
        if (!IsEditable)
        {
            throw new DomainException("ORDER_NOT_EDITABLE", $"Order in status {Status} can no longer be modified.");
        }
    }

    /// <summary>Any edit creates a new version and invalidates a previously presented summary.</summary>
    private void Touch(DateTime nowUtc)
    {
        Version++;
        if (Status == OrderStatus.AwaitingConfirmation)
        {
            Status = OrderStatus.Draft;
        }

        UpdatedAtUtc = nowUtc;
    }
}
