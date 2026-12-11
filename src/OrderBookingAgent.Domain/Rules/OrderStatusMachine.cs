using OrderBookingAgent.Domain.Common;
using OrderBookingAgent.Domain.Enums;

namespace OrderBookingAgent.Domain.Rules;

/// <summary>
/// Deterministic order status state machine. Every status change in the system goes through
/// <see cref="EnsureCanTransition"/>, so an illegal transition (e.g. Draft -> Shipped) is impossible.
/// </summary>
public static class OrderStatusMachine
{
    private static readonly IReadOnlyDictionary<OrderStatus, OrderStatus[]> Allowed = new Dictionary<OrderStatus, OrderStatus[]>
    {
        [OrderStatus.Draft] = [OrderStatus.Draft, OrderStatus.AwaitingConfirmation, OrderStatus.Cancelled],
        [OrderStatus.AwaitingConfirmation] = [OrderStatus.Draft, OrderStatus.AwaitingConfirmation, OrderStatus.Confirmed, OrderStatus.Cancelled],
        [OrderStatus.Confirmed] = [OrderStatus.Processing, OrderStatus.Cancelled],
        [OrderStatus.Processing] = [OrderStatus.Shipped, OrderStatus.Cancelled],
        [OrderStatus.Shipped] = [OrderStatus.Delivered],
        [OrderStatus.Delivered] = [],
        [OrderStatus.Cancelled] = []
    };

    public static bool CanTransition(OrderStatus from, OrderStatus to) =>
        Allowed.TryGetValue(from, out var targets) && targets.Contains(to);

    public static void EnsureCanTransition(OrderStatus from, OrderStatus to)
    {
        if (!CanTransition(from, to))
        {
            throw new DomainException("INVALID_STATUS_TRANSITION", $"Order cannot move from {from} to {to}.");
        }
    }

    public static bool IsEditable(OrderStatus status) =>
        status is OrderStatus.Draft or OrderStatus.AwaitingConfirmation;

    public static bool IsBooked(OrderStatus status) =>
        status is OrderStatus.Confirmed or OrderStatus.Processing or OrderStatus.Shipped or OrderStatus.Delivered;
}
