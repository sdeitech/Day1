using BookingAgent.Domain.Common;
using BookingAgent.Domain.Enums;

namespace BookingAgent.Domain.Entities;

/// <summary>
/// A server-side record of a state-changing operation proposed by the agent.
/// It can only be executed after the authenticated user explicitly confirmed it, and only once.
/// </summary>
public class PendingAction : BaseEntity
{
    public Guid UserId { get; set; }
    public string SessionId { get; set; } = default!;
    public PendingActionKind Kind { get; set; }
    public string PayloadJson { get; set; } = default!;
    public string PayloadHash { get; set; } = default!;
    public string Summary { get; set; } = default!;
    public PendingActionStatus Status { get; set; } = PendingActionStatus.Pending;
    public DateTime ExpiresAtUtc { get; set; }
    public DateTime? ConfirmedAtUtc { get; set; }
    public DateTime? ExecutedAtUtc { get; set; }
    public string? ResultReference { get; set; }
    public string? FailureReason { get; set; }
}

public class ChatSession : BaseEntity
{
    public Guid UserId { get; set; }
    public DateTime LastActiveUtc { get; set; } = DateTime.UtcNow;
    public string? Title { get; set; }
    public bool IsClosed { get; set; }
    public List<ChatMessage> Messages { get; set; } = new();
}

public class ChatMessage : BaseEntity
{
    public Guid ChatSessionId { get; set; }
    public ChatSession? ChatSession { get; set; }
    public Guid UserId { get; set; }
    public ChatRole Role { get; set; }
    /// <summary>Content stored with identifiers redacted (see PiiRedactor).</summary>
    public string Content { get; set; } = default!;
    public string? UiJson { get; set; }
}

public class IdempotencyRecord : BaseEntity
{
    public Guid UserId { get; set; }
    public string Key { get; set; } = default!;
    public string Scope { get; set; } = default!;
    public string RequestHash { get; set; } = default!;
    public string? ResultId { get; set; }
    public string? ResultReference { get; set; }
}

public class AuditLog : BaseEntity
{
    public Guid? UserId { get; set; }
    public string Action { get; set; } = default!;
    public string EntityType { get; set; } = default!;
    public string? EntityId { get; set; }
    public string Source { get; set; } = "API";
    public string? Detail { get; set; }
    public string? CorrelationId { get; set; }
}

public class SupportTicket : BaseEntity
{
    public string Reference { get; set; } = default!;
    public Guid UserId { get; set; }
    public string? SessionId { get; set; }
    public string Reason { get; set; } = default!;
    public SupportTicketStatus Status { get; set; } = SupportTicketStatus.Open;
}

/// <summary>
/// Occupancy cell (30 min) of a table. The unique (TableId, SlotStartUtc) index makes double booking
/// impossible at database level, even under concurrent requests.
/// </summary>
public class TableSlotLock : BaseEntity
{
    public Guid TableId { get; set; }
    public Guid ReservationId { get; set; }
    public DateTime SlotStartUtc { get; set; }
}
