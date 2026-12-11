using Agent.Shared.Common;

namespace Agent.Application.Contracts;

public sealed record UsageDto(int PromptTokens, int CompletionTokens);

public sealed record ChatResponse(
    Guid ConversationId,
    Guid MessageId,
    string Message,
    string WorkflowState,
    IReadOnlyList<UiBlock> Blocks,
    bool IsDemo,
    bool Handover,
    UsageDto? Usage);

public sealed record StartConversationResponse(Guid ConversationId, Guid SessionId, string WelcomeMessage, bool IsDemo);

public sealed record AgentSummaryDto(string Key, string Name, string Description, string AgentType, bool IsDemo, string WelcomeMessage, bool SupportsVoice);

public sealed record MessageDto(Guid Id, string Role, string Content, DateTime CreatedAt, IReadOnlyList<UiBlock> Blocks);

public sealed record ConversationSummaryDto(Guid Id, string AgentKey, string Status, string WorkflowState, DateTime StartedAt, DateTime LastActivityAt, string? Preview);

public sealed record ConversationDetailDto(Guid Id, string AgentKey, string Status, string WorkflowState, bool IsDemo, IReadOnlyList<MessageDto> Messages);

public sealed record SendMessageRequest(string Message);

public sealed record ConfirmationDecisionRequest(string Decision);

public sealed record FeedbackRequest(Guid? MessageId, int Rating, string? Comment);

// ---- Admin ----

public sealed record AgentConfigDto(
    string Key, string Name, string Description, string AgentType, bool Enabled, string LlmProvider, string Model,
    double Temperature, int MaxIterations, int MaxTokensPerTurn, int SessionTimeoutMinutes,
    IReadOnlyList<string> SupportedLanguages, string BusinessHours, bool AllowTextConfirmation,
    IReadOnlyList<string> EscalationKeywords, string WelcomeMessage, bool KnowledgeEnabled,
    IReadOnlyList<string> RequiredFields, string IntegrationMode, bool NotifyOnTransaction, int DailyMessageLimitPerUser,
    int Version, DateTime UpdatedAt);

public sealed record AgentConfigUpdateDto(
    string Name, string Description, bool Enabled, string LlmProvider, string Model,
    double Temperature, int MaxIterations, int MaxTokensPerTurn, int SessionTimeoutMinutes,
    IReadOnlyList<string> SupportedLanguages, string BusinessHours, bool AllowTextConfirmation,
    IReadOnlyList<string> EscalationKeywords, string WelcomeMessage, bool KnowledgeEnabled,
    IReadOnlyList<string> RequiredFields, bool NotifyOnTransaction, int DailyMessageLimitPerUser, int Version);

public sealed record PromptVersionDto(Guid Id, int Version, string Content, bool IsActive, string? Notes, DateTime CreatedAt, string? CreatedBy);

public sealed record CreatePromptRequest(string Content, string? Notes, bool Activate);

public sealed record ToolConfigDto(string Name, string Description, string Risk, bool Enabled, bool RequiresIdentity, bool RequiresConfirmation, IReadOnlyList<string> AllowedRoles);

public sealed record UpdateToolRequest(bool Enabled, IReadOnlyList<string> AllowedRoles);

public sealed record AdminConversationDto(Guid Id, string AgentKey, string UserId, string Status, string WorkflowState, int MessageCount, DateTime StartedAt, DateTime LastActivityAt);

public sealed record ToolExecutionDto(string ToolName, string Status, long DurationMs, DateTime CreatedAt, string? Error, string Arguments);

public sealed record AdminConversationDetailDto(Guid Id, string AgentKey, string UserId, string Status, string WorkflowState, bool IsDemo,
    IReadOnlyDictionary<string, string> CollectedData, IReadOnlyList<MessageDto> Messages, IReadOnlyList<ToolExecutionDto> ToolExecutions);

public sealed record TransactionDto(Guid Id, string? Reference, string AgentKey, string Kind, string Status, bool IsDemo, decimal? Amount, string? Currency, DateTime CreatedAt, Guid ConversationId, string? Error);

public sealed record HandoverDto(Guid Id, Guid ConversationId, string AgentKey, string Reason, string Status, string Priority, DateTime CreatedAt, string? AssignedTo, string? ResolutionNotes);

public sealed record ResolveHandoverRequest(string? Notes, bool ReturnToAgent);

public sealed record UsageRowDto(DateOnly Date, string AgentKey, int Requests, int PromptTokens, int CompletionTokens, decimal EstimatedCost);

public sealed record AgentStatsDto(string AgentKey, int Conversations, int Transactions, long Tokens, decimal Cost);

public sealed record DashboardDto(int Conversations, int ActiveConversations, int Transactions, int CompletedTransactions, int FailedTransactions,
    int PendingHandovers, long TotalTokens, decimal EstimatedCost, IReadOnlyList<AgentStatsDto> ByAgent);

public sealed record AuditLogDto(Guid Id, string Action, string EntityType, string? EntityId, string? UserId, DateTime CreatedAt, string? Details);

public sealed record IntegrationDto(string AgentKey, string Name, string Mode, string BaseUrl, bool Healthy);

public sealed record KnowledgeDocumentDto(Guid Id, string AgentKey, string Title, string FileName, int Version, string Status, int ChunkCount, DateTime CreatedAt, string? Error);
