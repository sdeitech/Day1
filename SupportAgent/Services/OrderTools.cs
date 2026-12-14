using System.ComponentModel;
using Microsoft.Extensions.AI;
using SupportAgent.Data;

namespace SupportAgent.Services;

/// <summary>Tools are scoped to the authenticated subject; the model never supplies a customer identity.</summary>
public sealed class OrderTools(string customerId, OrderRepository orders, ApprovalStore approvals)
{
    public List<PendingActionView> CreatedApprovals { get; } = [];

    public IEnumerable<AITool> AsAITools() =>
    [
        AIFunctionFactory.Create(ListMyOrdersAsync),
        AIFunctionFactory.Create(GetOrderStatusAsync),
        AIFunctionFactory.Create(RequestRefundAsync)
    ];

    [Description("List orders belonging to the currently authenticated customer. No customer identifier is accepted.")]
    public async Task<string> ListMyOrdersAsync(CancellationToken cancellationToken = default)
    {
        var list = await orders.ListForUserAsync(customerId, cancellationToken);
        return list.Count == 0 ? "No orders found." : string.Join("\n", list.Select(x => $"Order #{x.Id}: {x.Item}; {x.Amount:N2} {x.Currency}; status: {x.Status}"));
    }

    [Description("Get the status of one order belonging to the currently authenticated customer.")]
    public async Task<string> GetOrderStatusAsync([Description("Numeric order id")] int orderId, CancellationToken cancellationToken = default)
    {
        if (orderId <= 0) return "Invalid order id.";
        var order = await orders.GetForUserAsync(customerId, orderId, cancellationToken);
        return order is null ? "Order not found." : $"Order #{order.Id} ({order.Item}): {order.Status}. Amount: {order.Amount:N2} {order.Currency}.";
    }

    [Description("Create a refund request for a delivered order. This only creates a pending request; it never transfers money or approves the refund.")]
    public async Task<string> RequestRefundAsync(
        [Description("Numeric order id")] int orderId,
        [Description("Short reason provided by the customer, maximum 300 characters")] string reason,
        CancellationToken cancellationToken = default)
    {
        if (orderId <= 0) return "Invalid order id.";
        if (string.IsNullOrWhiteSpace(reason) || reason.Length > 300) return "A reason (maximum 300 characters) is required.";
        var order = await orders.GetForUserAsync(customerId, orderId, cancellationToken);
        if (order is null) return "Order not found.";
        if (!string.Equals(order.Status, "Delivered", StringComparison.OrdinalIgnoreCase)) return $"Only delivered orders can be submitted for a refund. Current status: {order.Status}.";
        var action = await approvals.AddAsync(new PendingActionEntity
        {
            CustomerId = customerId, OrderId = order.Id, Amount = order.Amount, Currency = order.Currency, Reason = reason.Trim()
        }, cancellationToken);
        CreatedApprovals.Add(new PendingActionView(action.Id, action.OrderId, action.Amount, action.Currency, action.Reason, action.Status, action.CreatedAt));
        return $"Refund request {action.Id} has been submitted and is pending review by a support agent. No refund has been issued.";
    }
}
