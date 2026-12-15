using Platform.Domain.Common;
using Platform.Shared.Primitives;

namespace Platform.Application.DTOs;

public sealed record AgentExecutionRequest(string Text, string? Workflow = null, string? InputType = null);

public sealed record AgentTraceDto(
    string Agent,
    string Status,
    string? Detail,
    DateTime StartedAtUtc,
    DateTime? CompletedAtUtc,
    int DurationMs);

public sealed record ToolTraceDto(
    string Tool,
    string Status,
    string ArgumentsSummary,
    string? ResultSummary,
    DateTime StartedAtUtc,
    DateTime? CompletedAtUtc,
    int DurationMs);

public sealed record AgentExecutionDto(
    Guid Id,
    string? Workflow,
    string Intent,
    string InputType,
    string Status,
    bool RequiresHumanApproval,
    bool IsMock,
    string? Summary,
    IReadOnlyList<string> ClarificationQuestions,
    IReadOnlyList<string> Warnings,
    object? Extraction,
    string? Error,
    IReadOnlyList<AgentTraceDto> Trace,
    IReadOnlyList<ToolTraceDto> ToolTrace,
    DateTime StartedAtUtc,
    DateTime? CompletedAtUtc);

public sealed record AgentExecutionSummaryDto(
    Guid Id,
    string? Workflow,
    string Intent,
    string Status,
    bool IsMock,
    string? Summary,
    DateTime StartedAtUtc,
    DateTime? CompletedAtUtc);

public sealed record AgentDefinitionDto(
    string Name,
    string Description,
    string Kind,
    IReadOnlyList<string> Tools);

public sealed record AgentListQuery(
    int Page = 1,
    int PageSize = 20,
    WorkflowType? Workflow = null,
    WorkflowStatus? Status = null);

public sealed record AgentCapabilitiesDto(
    IReadOnlyList<AgentDefinitionDto> Agents,
    IReadOnlyList<PromptInfoDto> Prompts,
    bool RequiresHumanApproval,
    string Note);

public sealed record ToolDefinitionDto(string Name, string Description);

public sealed record AgentCatalogDto(
    IReadOnlyList<AgentDefinitionDto> Agents,
    IReadOnlyList<ToolDefinitionDto> Tools,
    IReadOnlyList<string> States,
    string Note);
