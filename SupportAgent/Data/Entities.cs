namespace SupportAgent.Data;

public sealed class OrderEntity
{
    public int Id { get; set; }
    public string CustomerId { get; set; } = "";
    public string Item { get; set; } = "";
    public decimal Amount { get; set; }
    public string Currency { get; set; } = "INR";
    public string Status { get; set; } = "Processing";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public sealed class PendingActionEntity
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string CustomerId { get; set; } = "";
    public int OrderId { get; set; }
    public decimal Amount { get; set; }
    public string Currency { get; set; } = "INR";
    public string Reason { get; set; } = "";
    public string Status { get; set; } = "Pending";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? ReviewedAt { get; set; }
    public string? ReviewedBy { get; set; }
}

public sealed class ConversationEntity
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string UserId { get; set; } = "";
    public DateTimeOffset UpdatedAt { get; set; } = DateTimeOffset.UtcNow;
    public List<ConversationTurnEntity> Turns { get; set; } = [];
}

public sealed class ConversationTurnEntity
{
    public long Id { get; set; }
    public string ConversationId { get; set; } = "";
    public ConversationEntity? Conversation { get; set; }
    public string Role { get; set; } = "user";
    public string Text { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}

public sealed record ChatRequest(string Message, string? ConversationId);
public sealed record ChatReply(string ConversationId, string Reply, IReadOnlyList<PendingActionView> PendingApprovals);
public sealed record PendingActionView(string Id, int OrderId, decimal Amount, string Currency, string Reason, string Status, DateTimeOffset CreatedAt);
public sealed record ChatTurn(string Role, string Text);
