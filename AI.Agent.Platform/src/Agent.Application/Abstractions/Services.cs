using Agent.Application.Contracts;
using Agent.Domain.Entities;
using Agent.Domain.Enums;
using Agent.Shared.Common;
using Microsoft.EntityFrameworkCore;

namespace Agent.Application.Abstractions;

/// <summary>Persistence abstraction (EF Core). Tenant isolation is applied by global query filters.</summary>
public interface IAgentDbContext
{
    DbSet<Tenant> Tenants { get; }
    DbSet<AgentConfiguration> AgentConfigurations { get; }
    DbSet<AgentPromptVersion> AgentPromptVersions { get; }
    DbSet<AgentTool> AgentTools { get; }
    DbSet<AgentToolPermission> AgentToolPermissions { get; }
    DbSet<Conversation> Conversations { get; }
    DbSet<ConversationMessage> ConversationMessages { get; }
    DbSet<ConversationSession> ConversationSessions { get; }
    DbSet<WorkflowInstance> WorkflowInstances { get; }
    DbSet<ToolExecutionLog> ToolExecutionLogs { get; }
    DbSet<BookingTransaction> BookingTransactions { get; }
    DbSet<ConfirmationRecord> ConfirmationRecords { get; }
    DbSet<IdempotencyRecord> IdempotencyRecords { get; }
    DbSet<HumanHandoverRequest> HumanHandoverRequests { get; }
    DbSet<KnowledgeDocument> KnowledgeDocuments { get; }
    DbSet<KnowledgeChunk> KnowledgeChunks { get; }
    DbSet<AgentUsageMetric> AgentUsageMetrics { get; }
    DbSet<AuditLog> AuditLogs { get; }
    DbSet<AgentFeedback> AgentFeedback { get; }
    Task<int> SaveChangesAsync(CancellationToken ct = default);
}

/// <summary>The tenant the current operation runs for. Set from the JWT (or explicitly by trusted background code).</summary>
public interface ITenantContext
{
    string TenantId { get; }
    void Set(string tenantId);
}

public interface ICurrentUser
{
    string UserId { get; }
    string TenantId { get; }
    IReadOnlyList<string> Roles { get; }
    bool IsAuthenticated { get; }
    bool IsInRole(string role);
}

public interface IAgentConfigurationService
{
    Task<AgentConfiguration> GetEnabledAsync(string agentKey, CancellationToken ct);
    Task<AgentConfiguration?> FindAsync(string agentKey, CancellationToken ct);
    Task<string> GetActivePromptAsync(AgentConfiguration agent, CancellationToken ct);
    /// <summary>Tool name → allowed roles for enabled tools.</summary>
    Task<IReadOnlyDictionary<string, IReadOnlyList<string>>> GetToolPermissionsAsync(AgentConfiguration agent, CancellationToken ct);
    void Invalidate(string tenantId, string agentKey);
}

public interface IConversationService
{
    Task<Conversation> StartAsync(AgentConfiguration agent, string userId, string channel, bool isDemo, CancellationToken ct);
    /// <summary>Loads a conversation owned by the user (admins/staff may load any in their tenant).</summary>
    Task<Conversation> GetForUserAsync(Guid conversationId, CancellationToken ct);
    Task<ConversationMessage> AppendAsync(Conversation conversation, MessageRole role, string content, CancellationToken ct,
        IReadOnlyList<LlmToolCall>? toolCalls = null, string? toolCallId = null, string? toolName = null,
        IReadOnlyList<UiBlock>? blocks = null, LlmUsage? usage = null);
    /// <summary>Recent history converted to provider-neutral messages, truncated at a safe boundary.</summary>
    Task<IReadOnlyList<LlmMessage>> GetHistoryAsync(Guid conversationId, int maxMessages, CancellationToken ct);
}

/// <summary>Short-lived distributed session state (Redis): turn locks and session heartbeat.</summary>
public interface ISessionStateService
{
    Task<IAsyncDisposable?> TryAcquireTurnLockAsync(Guid conversationId, TimeSpan ttl, CancellationToken ct);
    Task TouchAsync(Guid conversationId, string userId, TimeSpan ttl, CancellationToken ct);
    Task<bool> IsActiveAsync(Guid conversationId, CancellationToken ct);
    /// <summary>Increments and returns the per-user daily message counter (usage limits).</summary>
    Task<long> IncrementDailyCounterAsync(string tenantId, string userId, string agentKey, CancellationToken ct);
}

public interface IWorkflowEngine
{
    Task<WorkflowContext> LoadAsync(Conversation conversation, CancellationToken ct);
    Task SaveAsync(WorkflowContext context, CancellationToken ct);
    IReadOnlyList<string> GetMissingFields(AgentConfiguration agent, WorkflowContext context);
}

public sealed record ConfirmationRequest(
    string Kind,
    string CommitToolName,
    object Payload,
    string Summary,
    IReadOnlyDictionary<string, string> Details,
    TimeSpan? Ttl = null);

public interface IConfirmationService
{
    /// <summary>Creates a pending confirmation (superseding older ones) and returns the UI card.</summary>
    Task<(ConfirmationRecord Record, UiBlock Block)> CreateAsync(ToolContext context, ConfirmationRequest request, CancellationToken ct);
    Task<ConfirmationRecord?> GetPendingAsync(WorkflowContext workflow, CancellationToken ct);
    /// <summary>Validates and accepts a confirmation. Throws when invalid, expired or tampered.</summary>
    Task<ConfirmationRecord> AcceptAsync(WorkflowContext workflow, Guid confirmationId, string userId, string channel, CancellationToken ct);
    Task RejectAsync(WorkflowContext workflow, Guid confirmationId, string userId, string channel, CancellationToken ct);
    Task SupersedePendingAsync(WorkflowContext workflow, CancellationToken ct);
    Task MarkExecutedAsync(ConfirmationRecord record, CancellationToken ct);
    T ReadPayload<T>(ConfirmationRecord record);
}

public sealed record TransactionRequest(
    TransactionKind Kind,
    ConfirmationRecord Confirmation,
    decimal? Amount = null,
    string? Currency = null);

public sealed record TransactionExecutionResult(
    TransactionStatus Status,
    string? ExternalReference,
    string? ResponseJson,
    string? ErrorMessage,
    bool WasDuplicate);

/// <summary>Raised by business adapters when the authoritative system rejects a transaction (e.g. slot taken).</summary>
public sealed class BusinessRuleException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}

public interface ITransactionService
{
    /// <summary>
    /// Executes a confirmed, idempotent transaction. Duplicate executions return the stored outcome; timeouts
    /// lead to reconciliation rather than blind retries.
    /// </summary>
    Task<TransactionExecutionResult> ExecuteAsync(ToolContext context, TransactionRequest request,
        Func<string, CancellationToken, Task<(string Reference, string ResponseJson, TransactionStatus Status)>> execute,
        CancellationToken ct);

    Task<TransactionExecutionResult?> ReconcileAsync(BookingTransaction transaction, CancellationToken ct);
    Task<BookingTransaction?> FindByReferenceAsync(string reference, CancellationToken ct);
}

public interface IHumanHandoverService
{
    Task<HumanHandoverRequest> RequestAsync(WorkflowContext workflow, string reason, HandoverPriority priority, CancellationToken ct);
    Task<HumanHandoverRequest> AssignAsync(Guid handoverId, string staffUserId, CancellationToken ct);
    Task<HumanHandoverRequest> ResolveAsync(Guid handoverId, string staffUserId, string? notes, bool returnToAgent, CancellationToken ct);
}

public sealed record NotificationMessage(string TenantId, string AgentKey, string RecipientReference, string Template, IReadOnlyDictionary<string, string> Data);

public interface INotificationService
{
    Task SendAsync(NotificationMessage message, CancellationToken ct);
}

public interface IAuditService
{
    Task LogAsync(string action, string entityType, string? entityId, object? details, CancellationToken ct);
}

public sealed record KnowledgeSearchResult(Guid DocumentId, string Title, int ChunkIndex, string Content, double Score);

public interface IKnowledgeService
{
    Task<KnowledgeDocument> IngestAsync(string agentKey, string title, string fileName, string contentType, Stream content, CancellationToken ct);
    Task<KnowledgeDocument> ReindexAsync(Guid documentId, CancellationToken ct);
    Task DeleteAsync(Guid documentId, CancellationToken ct);
    Task<IReadOnlyList<KnowledgeSearchResult>> SearchAsync(string agentKey, string query, int topK, CancellationToken ct);
}

/// <summary>Extracts plain text from uploaded documents (txt, md, pdf).</summary>
public interface IDocumentTextExtractor
{
    bool Supports(string fileName, string contentType);
    Task<string> ExtractAsync(Stream content, string fileName, CancellationToken ct);
}

/// <summary>Receives streaming events during a turn (SignalR, SSE…).</summary>
public interface IChatEventSink
{
    Task StatusAsync(string text);
    Task DeltaAsync(string text);
}

public interface IAgentOrchestrator
{
    Task<StartConversationResponse> StartConversationAsync(string agentKey, string channel, CancellationToken ct);
    Task<ChatResponse> HandleMessageAsync(string agentKey, Guid conversationId, string message, IChatEventSink? sink, CancellationToken ct);
    Task<ChatResponse> HandleConfirmationAsync(Guid conversationId, Guid confirmationId, bool confirm, IChatEventSink? sink, CancellationToken ct);
}
