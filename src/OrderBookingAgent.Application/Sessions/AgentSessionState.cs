using OrderBookingAgent.Application.DTOs;

namespace OrderBookingAgent.Application.Sessions;

/// <summary>Controlled workflow states for one conversation. Transitions are driven only by business services.</summary>
public enum WorkflowState
{
    New = 0,
    Browsing = 1,
    CollectingDetails = 2,
    ReadyForReview = 3,
    AwaitingConfirmation = 4,
    Confirmed = 5,
    Cancelled = 6
}

public sealed class ConversationTurn
{
    public string Role { get; set; } = "user";
    public string Content { get; set; } = string.Empty;
    public DateTime TimestampUtc { get; set; }
}

public sealed class SelectedItem
{
    public int ProductId { get; set; }
    public string Sku { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public int Quantity { get; set; }
    public decimal UnitPrice { get; set; }
}

/// <summary>The customer has been shown the summary of a specific draft version.</summary>
public sealed class PendingConfirmation
{
    public Guid OrderId { get; set; }
    public int Version { get; set; }
    public decimal GrandTotal { get; set; }
    public DateTime PresentedAtUtc { get; set; }
}

/// <summary>
/// Explicit customer approval detected deterministically from the customer's own raw message (never from the LLM).
/// Bound to an exact draft id + version and valid for a single agent turn.
/// </summary>
public sealed class ConfirmationGrant
{
    public Guid OrderId { get; set; }
    public int Version { get; set; }
    public DateTime GrantedAtUtc { get; set; }
    public string Evidence { get; set; } = string.Empty;
}

/// <summary>
/// Everything the agent remembers about one conversation. Plain serializable POCO so the store can be swapped
/// for Redis (the in-memory store already round-trips it through JSON).
/// </summary>
public sealed class AgentSessionState
{
    public string SessionId { get; set; } = string.Empty;
    public DateTime CreatedAtUtc { get; set; }
    public DateTime LastActivityUtc { get; set; }
    public WorkflowState WorkflowState { get; set; } = WorkflowState.New;

    public Guid? VerifiedCustomerId { get; set; }
    public string? CustomerName { get; set; }
    public string? CustomerEmail { get; set; }
    public string? CustomerPhone { get; set; }
    public AddressDto? DeliveryAddress { get; set; }

    public List<SelectedItem> SelectedItems { get; set; } = [];
    public Guid? DraftOrderId { get; set; }
    public int? DraftVersion { get; set; }
    public PendingConfirmation? PendingConfirmation { get; set; }
    public ConfirmationGrant? ConfirmationGrant { get; set; }

    public Guid? LastOrderId { get; set; }
    public List<string> ConfirmedOrderNumbers { get; set; } = [];
    public List<ConversationTurn> History { get; set; } = [];
    public int GuardrailViolations { get; set; }
}
