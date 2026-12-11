using System.ComponentModel.DataAnnotations;
using OrderBookingAgent.Application.Agent;
using OrderBookingAgent.Application.DTOs;

namespace OrderBookingAgent.API.Contracts;

/// <summary>A customer chat message. Omit <c>sessionId</c> to start a new conversation automatically.</summary>
public sealed class ChatRequest
{
    /// <example>sess_3f0c9a1e2b8d4c6fa1b2c3d4e5f60718</example>
    [StringLength(64)]
    public string? SessionId { get; set; }

    /// <example>I want 2 Dell laptops and 1 wireless mouse</example>
    [Required]
    [StringLength(2000, MinimumLength = 1)]
    public string Message { get; set; } = string.Empty;
}

public sealed record AiProviderResponse(string Provider, string Model, bool IsMock, string Description)
{
    public static AiProviderResponse From(AiProviderInfo info) => new(info.Provider, info.Model, info.IsMock, info.Description);
}

public sealed record ChatResponse(
    string SessionId,
    string Reply,
    string ExecutionStatus,
    string WorkflowState,
    AiProviderResponse AiProvider,
    IReadOnlyList<ProductDto> Products,
    OrderSummaryDto? DraftOrder,
    ConfirmOrderResultDto? ConfirmedOrder,
    bool AwaitingConfirmation,
    bool EscalationRequired,
    IReadOnlyList<ToolCallRecord> ToolCalls,
    IReadOnlyList<string> Warnings)
{
    public static ChatResponse From(AgentChatResult r) =>
        new(r.SessionId, r.Reply, r.Status.ToString(), r.WorkflowState, AiProviderResponse.From(r.Provider), r.Products, r.DraftOrder,
            r.ConfirmedOrder, r.AwaitingConfirmation, r.EscalationRequired, r.ToolCalls, r.Warnings);
}

public sealed record CreateSessionResponse(string SessionId, DateTime CreatedAtUtc, string WorkflowState, AiProviderResponse AiProvider);

public sealed record SessionCustomerResponse(bool IsVerifiedReturningCustomer, string? Name, string? Email, string? Phone);

public sealed record PendingConfirmationResponse(Guid OrderId, int Version, decimal GrandTotal, DateTime PresentedAtUtc);

public sealed record ConversationTurnResponse(string Role, string Content, DateTime TimestampUtc);

public sealed record SessionStateResponse(
    string SessionId,
    string WorkflowState,
    DateTime CreatedAtUtc,
    DateTime LastActivityUtc,
    SessionCustomerResponse Customer,
    AddressDto? DeliveryAddress,
    IReadOnlyList<SelectedItemResponse> SelectedItems,
    OrderSummaryDto? DraftOrder,
    PendingConfirmationResponse? PendingConfirmation,
    IReadOnlyList<string> ConfirmedOrderNumbers,
    IReadOnlyList<ConversationTurnResponse> History);

public sealed record SelectedItemResponse(int ProductId, string Sku, string Name, int Quantity, decimal UnitPrice);

/// <summary>Explicit customer confirmation (the "Confirm Order" button). Bound to the exact draft id and version shown.</summary>
public sealed class ConfirmOrderRequest
{
    [Required]
    public Guid DraftOrderId { get; set; }

    [Range(1, int.MaxValue)]
    public int DraftVersion { get; set; }

    /// <summary>Optional client-generated idempotency key; retries with the same key never create a second order. The Idempotency-Key header is also accepted.</summary>
    [StringLength(100)]
    public string? IdempotencyKey { get; set; }
}

public sealed record ConfirmOrderResponse(string Message, ConfirmOrderResultDto Order);
