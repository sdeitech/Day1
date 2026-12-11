using System.ComponentModel.DataAnnotations;

namespace OrderAgent.Web.Models;

// ---------- Agent ----------

public record ChatRequest(
    [Required, StringLength(4000, MinimumLength = 1)] string Message,
    string? ConversationId = null);

public record ApprovalDecision([Required] string ActionId, bool Approved);

public record ApprovalRequest([Required, MinLength(1)] List<ApprovalDecision> Decisions);

public static class AgentStatus
{
    public const string Completed = "completed";
    public const string AwaitingApproval = "awaiting_approval";
    public const string Refused = "refused";
    public const string StepLimitReached = "step_limit_reached";
}

public record PendingActionDto(string ActionId, string Tool, string Summary);

public record ToolCallDto(string Tool, string Input, string Result, bool IsError);

public record AgentResponse(
    string ConversationId,
    string Status,
    string Reply,
    IReadOnlyList<PendingActionDto> PendingActions,
    IReadOnlyList<ToolCallDto> ToolCalls);

public record AgentInfo(string Mode, string Model);

// ---------- Orders (plain REST, no AI) ----------

public record OrderItemRequest([Required] string Sku, [Range(1, 1000)] int Quantity);

public record CreateOrderRequest(
    [Required] string CustomerId,
    [Required] string ShippingAddress,
    [Required, MinLength(1)] List<OrderItemRequest> Items);

public record OrderLineDto(string Sku, string Name, int Quantity, decimal UnitPrice, decimal LineTotal);

public record OrderDto(
    string OrderId,
    string CustomerId,
    string Status,
    string ShippingAddress,
    DateTime CreatedAtUtc,
    IReadOnlyList<OrderLineDto> Items,
    decimal Total)
{
    public static OrderDto From(Order o) => new(
        o.OrderId, o.CustomerId, o.Status.ToString(), o.ShippingAddress, o.CreatedAtUtc,
        o.Lines.Select(l => new OrderLineDto(l.Sku, l.Name, l.Quantity, l.UnitPrice, l.LineTotal)).ToList(),
        o.Total);
}
