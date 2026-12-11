using OrderBookingAgent.Application.DTOs;

namespace OrderBookingAgent.Application.Agent;

/// <summary>Outcome of one agent turn. Failed / pending / successful executions are always distinguishable.</summary>
public enum AgentRunStatus
{
    Completed,
    Blocked,
    Failed,
    TimedOut
}

public enum ToolExecutionStatus
{
    Succeeded,
    Failed,
    Rejected,
    RequiresInput,
    RequiresConfirmation
}

public sealed record ToolCallRecord(string ToolName, ToolExecutionStatus Status, string Message, string? ErrorCode, long DurationMs);

public sealed record AiProviderInfo(string Provider, string Model, bool IsMock, string Description);

public sealed record AgentChatResult(
    string SessionId,
    string Reply,
    AgentRunStatus Status,
    string WorkflowState,
    AiProviderInfo Provider,
    IReadOnlyList<ProductDto> Products,
    OrderSummaryDto? DraftOrder,
    ConfirmOrderResultDto? ConfirmedOrder,
    bool AwaitingConfirmation,
    bool EscalationRequired,
    IReadOnlyList<ToolCallRecord> ToolCalls,
    IReadOnlyList<string> Warnings);

public interface IAgentChatService
{
    AiProviderInfo Provider { get; }

    Task<AgentChatResult> ChatAsync(string sessionId, string message, CancellationToken ct = default);
}
