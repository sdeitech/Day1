using System.Text.Json;
using System.Text.Json.Nodes;
using Agent.Domain.Entities;
using Agent.Domain.Enums;
using Agent.Shared.Common;

namespace Agent.Application.Abstractions;

/// <summary>
/// An agent type contributed by a module (Clinic, Flourish…). The core engine only depends on this
/// contract; adding a new agent never requires changes to the orchestrator.
/// </summary>
public interface IAgent
{
    /// <summary>Stable type identifier, e.g. "clinic-booking".</summary>
    string AgentType { get; }
    string DefaultKey { get; }
    string DefaultName { get; }
    string DefaultDescription { get; }
    string DefaultWelcomeMessage { get; }
    string DefaultSystemPrompt { get; }
    IReadOnlyList<string> DefaultRequiredFields { get; }
    /// <summary>Information shared with the LLM about the integration (e.g. "mock").</summary>
    bool UsesMockIntegrations { get; }
    /// <summary>Approved sample knowledge seeded for development (synthetic content).</summary>
    IReadOnlyList<KnowledgeSeed> SampleKnowledge => [];
}

public sealed record KnowledgeSeed(string Title, string FileName, string Content);

public interface IAgentRegistry
{
    IAgent? Find(string agentType);
    IReadOnlyList<IAgent> All { get; }
}

/// <summary>Static policy of a tool. Enforced by the executor, never by the prompt.</summary>
public sealed record ToolPolicy
{
    public bool RequiresVerifiedIdentity { get; init; }
    /// <summary>States in which the tool may run. Null = any non-terminal, non-executing state.</summary>
    public IReadOnlySet<WorkflowState>? AllowedStates { get; init; }
    public TimeSpan Timeout { get; init; } = TimeSpan.FromSeconds(20);
    /// <summary>Roles allowed by default (seeded into AgentToolPermissions).</summary>
    public IReadOnlyList<string> DefaultRoles { get; init; } = [Roles.Customer, Roles.Admin, Roles.Staff];

    public static readonly ToolPolicy Default = new();
}

/// <summary>
/// A function the LLM may request. Implementations must validate arguments, call authoritative
/// business APIs only, and never trust LLM supplied identifiers for authorization.
/// </summary>
public interface IAgentTool
{
    string Name { get; }
    string Description { get; }
    /// <summary>Agent type this tool belongs to, or "*" for platform tools available to every agent.</summary>
    string AgentType { get; }
    ToolRiskLevel Risk { get; }
    ToolPolicy Policy { get; }
    JsonObject ParametersSchema { get; }
    Task<ToolResult> ExecuteAsync(ToolContext context, JsonElement arguments, CancellationToken ct);
}

public interface IToolRegistry
{
    IReadOnlyList<IAgentTool> GetTools(string agentType);
    IAgentTool? Find(string agentType, string toolName);
}

public sealed class ToolResult
{
    public bool Success { get; init; }
    /// <summary>Data returned to the LLM (serialized to JSON). Keep minimal; never include secrets.</summary>
    public object? Data { get; init; }
    public string? ErrorCode { get; init; }
    public string? ErrorMessage { get; init; }
    public List<UiBlock> Blocks { get; init; } = [];
    /// <summary>Deterministic user-facing message (used for commit results instead of LLM phrasing).</summary>
    public string? UserMessage { get; init; }

    public static ToolResult Ok(object? data, params UiBlock[] blocks) => new() { Success = true, Data = data, Blocks = [.. blocks] };

    public static ToolResult Fail(string code, string message, object? data = null) =>
        new() { Success = false, ErrorCode = code, ErrorMessage = message, Data = data ?? new { error = code, message } };
}

public sealed class ToolContext
{
    public required string TenantId { get; init; }
    public required string UserId { get; init; }
    public required IReadOnlyList<string> Roles { get; init; }
    public required AgentConfiguration Agent { get; init; }
    public required WorkflowContext Workflow { get; init; }
    public required string CorrelationId { get; init; }
    public bool IsDemo { get; init; }
    /// <summary>Set only when the commit tool runs for a confirmation the user accepted server-side.</summary>
    public ConfirmationRecord? AcceptedConfirmation { get; set; }
    public Guid ConversationId => Workflow.ConversationId;
}

/// <summary>Outcome of the executor, including policy denials.</summary>
public sealed record ToolExecutionOutcome(string ToolName, ToolExecutionStatus Status, ToolResult Result, long DurationMs);

public interface IToolExecutor
{
    Task<ToolExecutionOutcome> ExecuteAsync(ToolContext context, LlmToolCall call, CancellationToken ct);
    /// <summary>Tool definitions the current user may see for this agent (enabled + permitted).</summary>
    Task<IReadOnlyList<LlmToolDefinition>> GetAvailableToolsAsync(ToolContext context, CancellationToken ct);
}

/// <summary>Optional reconciliation hook for commit tools whose outcome may be unknown (timeouts).</summary>
public interface ITransactionReconciler
{
    string AgentType { get; }
    bool CanReconcile(TransactionKind kind);
    /// <summary>Queries the business system by idempotency key. Returns null when the system has no record.</summary>
    Task<ReconciliationResult?> ReconcileAsync(BookingTransaction transaction, CancellationToken ct);
}

public sealed record ReconciliationResult(bool Completed, string? ExternalReference, string? Status, string? ResponseJson);

/// <summary>Input guardrail (emergency detection, escalation, prompt injection…).</summary>
public interface IConversationGuard
{
    /// <summary>Agent type this guard applies to, or "*" for all agents.</summary>
    string AgentType { get; }
    int Order { get; }
    Task<GuardResult> CheckAsync(GuardContext context, CancellationToken ct);
}

public sealed record GuardContext(AgentConfiguration Agent, WorkflowContext Workflow, string Message, string TenantId, string UserId);

public sealed record GuardResult
{
    public static readonly GuardResult Pass = new();
    /// <summary>When set, the LLM is not called and this response is returned.</summary>
    public string? ShortCircuitMessage { get; init; }
    public List<UiBlock> Blocks { get; init; } = [];
    /// <summary>Extra system guidance appended for this turn (e.g. injection warning).</summary>
    public string? SystemNote { get; init; }
    public bool RequestHandover { get; init; }
    public HandoverPriority HandoverPriority { get; init; } = HandoverPriority.Normal;
    public string? HandoverReason { get; init; }
}
