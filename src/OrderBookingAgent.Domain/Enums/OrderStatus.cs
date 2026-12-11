namespace OrderBookingAgent.Domain.Enums;

/// <summary>
/// Lifecycle of an order. <see cref="Draft"/> and <see cref="AwaitingConfirmation"/> are pre-booking states:
/// no stock is reserved and no order number exists until the order reaches <see cref="Confirmed"/>.
/// </summary>
public enum OrderStatus
{
    Draft = 1,
    AwaitingConfirmation = 2,
    Confirmed = 3,
    Processing = 4,
    Shipped = 5,
    Delivered = 6,
    Cancelled = 7
}
