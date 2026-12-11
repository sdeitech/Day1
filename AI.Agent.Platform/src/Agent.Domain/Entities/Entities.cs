using Agent.Domain.Enums;

namespace Agent.Domain.Entities;

/// <summary>Marks entities that belong to a single tenant. A global query filter enforces isolation.</summary>
public interface ITenantScoped
{
    string TenantId { get; set; }
}

public abstract class Entity
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public abstract class TenantEntity : Entity, ITenantScoped
{
    public string TenantId { get; set; } = string.Empty;
}

public sealed class Tenant
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public sealed class AgentConfiguration : TenantEntity
{
    public string Key { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    /// <summary>Registered agent module type, e.g. "clinic-booking". Must match an <c>IAgentDefinition.AgentType</c>.</summary>
    public string AgentType { get; set; } = string.Empty;
    public bool Enabled { get; set; } = true;
    public string LlmProvider { get; set; } = string.Empty;
    public string Model { get; set; } = string.Empty;
    public double Temperature { get; set; } = 0.2;
    public int MaxIterations { get; set; } = 6;
    public int MaxTokensPerTurn { get; set; } = 40000;
    public int SessionTimeoutMinutes { get; set; } = 30;
    public List<string> SupportedLanguages { get; set; } = ["en"];
    public string BusinessHours { get; set; } = string.Empty;
    public bool AllowTextConfirmation { get; set; } = true;
    public List<string> EscalationKeywords { get; set; } = [];
    public string WelcomeMessage { get; set; } = string.Empty;
    public bool KnowledgeEnabled { get; set; } = true;
    public List<string> RequiredFields { get; set; } = [];
    public IntegrationMode IntegrationMode { get; set; } = IntegrationMode.Mock;
    public bool NotifyOnTransaction { get; set; } = true;
    public int DailyMessageLimitPerUser { get; set; } = 200;
    public int ConfigVersion { get; set; } = 1;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public string? UpdatedBy { get; set; }
    /// <summary>Optimistic concurrency token (PostgreSQL xmin).</summary>
    public uint RowVersion { get; set; }

    public List<AgentPromptVersion> Prompts { get; set; } = [];
    public List<AgentTool> Tools { get; set; } = [];
}

public sealed class AgentPromptVersion : TenantEntity
{
    public Guid AgentConfigurationId { get; set; }
    public int VersionNumber { get; set; }
    public string Content { get; set; } = string.Empty;
    public string? Notes { get; set; }
    public bool IsActive { get; set; }
    public string? CreatedBy { get; set; }
}

public sealed class AgentTool : TenantEntity
{
    public Guid AgentConfigurationId { get; set; }
    public string Name { get; set; } = string.Empty;
    public bool Enabled { get; set; } = true;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public List<AgentToolPermission> Permissions { get; set; } = [];
}

public sealed class AgentToolPermission : TenantEntity
{
    public Guid AgentToolId { get; set; }
    public string Role { get; set; } = string.Empty;
}

public sealed class Conversation : TenantEntity
{
    public Guid AgentConfigurationId { get; set; }
    public string AgentKey { get; set; } = string.Empty;
    public string UserId { get; set; } = string.Empty;
    public string Channel { get; set; } = "chat";
    public ConversationStatus Status { get; set; } = ConversationStatus.Active;
    public DateTime LastActivityAt { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAt { get; set; }
    public string Language { get; set; } = "en";
    public bool IsDemo { get; set; }
    public int MessageCount { get; set; }
    public uint RowVersion { get; set; }
}

public sealed class ConversationMessage : TenantEntity
{
    public Guid ConversationId { get; set; }
    public MessageRole Role { get; set; }
    public string Content { get; set; } = string.Empty;
    /// <summary>Serialized tool calls requested by the assistant (provider-neutral format).</summary>
    public string? ToolCallsJson { get; set; }
    public string? ToolCallId { get; set; }
    public string? ToolName { get; set; }
    /// <summary>Structured UI blocks (slots, products, confirmation cards) shown with the message.</summary>
    public string? BlocksJson { get; set; }
    public int PromptTokens { get; set; }
    public int CompletionTokens { get; set; }
    public long Sequence { get; set; }
}

public sealed class ConversationSession : TenantEntity
{
    public Guid ConversationId { get; set; }
    public string UserId { get; set; } = string.Empty;
    public string Channel { get; set; } = "chat";
    public DateTime LastSeenAt { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAt { get; set; }
    public bool IsActive { get; set; } = true;
}

public sealed class WorkflowInstance : TenantEntity
{
    public Guid ConversationId { get; set; }
    public string AgentKey { get; set; } = string.Empty;
    public WorkflowState State { get; set; } = WorkflowState.Initialized;
    public string? Intent { get; set; }
    /// <summary>Structured information collected so far (JSON object of string values).</summary>
    public string CollectedDataJson { get; set; } = "{}";
    public string? VerifiedSubjectId { get; set; }
    public string? VerifiedSubjectType { get; set; }
    public DateTime? VerifiedAt { get; set; }
    public Guid? PendingConfirmationId { get; set; }
    public string? LastTransactionReference { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public uint RowVersion { get; set; }
}

public sealed class ToolExecutionLog : TenantEntity
{
    public Guid ConversationId { get; set; }
    public string AgentKey { get; set; } = string.Empty;
    public string ToolName { get; set; } = string.Empty;
    /// <summary>Arguments with sensitive values masked.</summary>
    public string ArgumentsMasked { get; set; } = "{}";
    public string? ResultSummary { get; set; }
    public ToolExecutionStatus Status { get; set; }
    public string? ErrorCode { get; set; }
    public string? ErrorMessage { get; set; }
    public long DurationMs { get; set; }
    public string? CorrelationId { get; set; }
}

public sealed class BookingTransaction : TenantEntity
{
    public Guid ConversationId { get; set; }
    public string AgentKey { get; set; } = string.Empty;
    public TransactionKind Kind { get; set; }
    public TransactionStatus Status { get; set; } = TransactionStatus.Pending;
    public string IdempotencyKey { get; set; } = string.Empty;
    public Guid ConfirmationRecordId { get; set; }
    public string? ExternalReference { get; set; }
    public string RequestHash { get; set; } = string.Empty;
    public string? ResponseJson { get; set; }
    public decimal? Amount { get; set; }
    public string? Currency { get; set; }
    public bool IsDemo { get; set; }
    public string? ErrorMessage { get; set; }
    public int Attempts { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? CompletedAt { get; set; }
    public uint RowVersion { get; set; }
}

public sealed class ConfirmationRecord : TenantEntity
{
    public Guid ConversationId { get; set; }
    public string Kind { get; set; } = string.Empty;
    /// <summary>The commit tool that executes once the user confirms.</summary>
    public string CommitToolName { get; set; } = string.Empty;
    /// <summary>Server-built commit payload. Never supplied by the LLM at commit time.</summary>
    public string PayloadJson { get; set; } = "{}";
    public string PayloadHash { get; set; } = string.Empty;
    public string Summary { get; set; } = string.Empty;
    public string DetailsJson { get; set; } = "{}";
    public ConfirmationStatus Status { get; set; } = ConfirmationStatus.Pending;
    public DateTime ExpiresAt { get; set; }
    public DateTime? DecidedAt { get; set; }
    public string? DecidedBy { get; set; }
    public string? DecisionChannel { get; set; }
    public uint RowVersion { get; set; }
}

public sealed class IdempotencyRecord : TenantEntity
{
    public string Key { get; set; } = string.Empty;
    public string Scope { get; set; } = string.Empty;
    public string RequestHash { get; set; } = string.Empty;
    public IdempotencyStatus Status { get; set; } = IdempotencyStatus.InProgress;
    public string? ResponseJson { get; set; }
    public DateTime ExpiresAt { get; set; }
}

public sealed class HumanHandoverRequest : TenantEntity
{
    public Guid ConversationId { get; set; }
    public string AgentKey { get; set; } = string.Empty;
    public string Reason { get; set; } = string.Empty;
    public HandoverPriority Priority { get; set; } = HandoverPriority.Normal;
    public HandoverStatus Status { get; set; } = HandoverStatus.Pending;
    public string? AssignedTo { get; set; }
    public DateTime? AssignedAt { get; set; }
    public DateTime? ResolvedAt { get; set; }
    public string? ResolutionNotes { get; set; }
}

public sealed class KnowledgeDocument : TenantEntity
{
    public string AgentKey { get; set; } = string.Empty;
    public string Title { get; set; } = string.Empty;
    public string FileName { get; set; } = string.Empty;
    public string ContentType { get; set; } = string.Empty;
    public int Version { get; set; } = 1;
    public KnowledgeDocumentStatus Status { get; set; } = KnowledgeDocumentStatus.Pending;
    public string ContentHash { get; set; } = string.Empty;
    public string RawText { get; set; } = string.Empty;
    public string? Error { get; set; }
    public string? CreatedBy { get; set; }
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public bool IsDeleted { get; set; }
    public List<KnowledgeChunk> Chunks { get; set; } = [];
}

public sealed class KnowledgeChunk : TenantEntity
{
    public Guid DocumentId { get; set; }
    public string AgentKey { get; set; } = string.Empty;
    public int ChunkIndex { get; set; }
    public string Content { get; set; } = string.Empty;
    /// <summary>Embedding vector (null when no embedding provider is configured; keyword search is used instead).</summary>
    public float[]? Embedding { get; set; }
}

public sealed class AgentUsageMetric : TenantEntity
{
    public Guid? ConversationId { get; set; }
    public string AgentKey { get; set; } = string.Empty;
    public string Provider { get; set; } = string.Empty;
    public string Model { get; set; } = string.Empty;
    public int Requests { get; set; }
    public int PromptTokens { get; set; }
    public int CompletionTokens { get; set; }
    public decimal EstimatedCost { get; set; }
    public long LatencyMs { get; set; }
}

public sealed class AuditLog : TenantEntity
{
    public string? UserId { get; set; }
    public string Action { get; set; } = string.Empty;
    public string EntityType { get; set; } = string.Empty;
    public string? EntityId { get; set; }
    public string? DetailsJson { get; set; }
    public string? CorrelationId { get; set; }
}

public sealed class AgentFeedback : TenantEntity
{
    public Guid ConversationId { get; set; }
    public Guid? MessageId { get; set; }
    public string UserId { get; set; } = string.Empty;
    public int Rating { get; set; }
    public string? Comment { get; set; }
}
