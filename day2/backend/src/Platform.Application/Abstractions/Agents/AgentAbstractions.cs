using Platform.Domain.Common;
using Platform.Shared.Primitives;

namespace Platform.Application.Abstractions.Agents;

public sealed record AgentDefinition(string Name, string Description);

public sealed record ToolDefinition(string Name, string Description);

public sealed record IntentResult(
    WorkflowType? Workflow,
    string Intent,
    double Confidence,
    bool RequiresClarification,
    string? Question,
    bool IsMock);

public sealed class AgentContext
{
    public required Guid ExecutionId { get; init; }
    public required string Input { get; init; }
    public required InputSource InputType { get; init; }
    public string? RequestedWorkflow { get; init; }
    public WorkflowType? Workflow { get; set; }
    public IntentResult? Intent { get; set; }
    public object? Extraction { get; set; }
    public List<string> ClarificationQuestions { get; } = new();
    public List<string> Warnings { get; } = new();
    public string? Summary { get; set; }
    public bool IsMock { get; set; }
}

public sealed record AgentResult(
    AgentRunStatus Status,
    string Detail,
    object? Output = null,
    IReadOnlyList<string>? Warnings = null)
{
    public static AgentResult Completed(string detail, object? output = null,
        IReadOnlyList<string>? warnings = null) => new(AgentRunStatus.Completed, detail, output, warnings);

    public static AgentResult Failed(string detail) => new(AgentRunStatus.Failed, detail);
}

public interface IAgent
{
    string Name { get; }
    string Description { get; }
    Task<AgentResult> ExecuteAsync(AgentContext context, CancellationToken cancellationToken);
}

public sealed record ToolRequest(
    Guid ExecutionId,
    IReadOnlyDictionary<string, string?> Arguments);

public sealed record ToolResult(bool Success, string Summary,
    IReadOnlyDictionary<string, string?>? Data = null);

public interface ITool
{
    string Name { get; }
    string Description { get; }
    Task<ToolResult> ExecuteAsync(ToolRequest request, CancellationToken cancellationToken);
}

public interface IAgentRegistry
{
    IReadOnlyList<AgentDefinition> Definitions { get; }
    IAgent IntentDetection { get; }
    IAgent Validation { get; }
    IAgent Review { get; }
    IAgent ExtractionFor(WorkflowType workflow);
    IReadOnlyList<DTOs.AgentDefinitionDto> Describe();
}

public interface IToolRegistry
{
    IReadOnlyList<ToolDefinition> Definitions { get; }
    Task<ToolResult> ExecuteAsync(Guid executionId, string toolName,
        IReadOnlyDictionary<string, string?> arguments, CancellationToken cancellationToken);
}

public interface IAgentOrchestrator
{
    Task<DTOs.AgentExecutionDto> ExecuteAsync(DTOs.AgentExecutionRequest request,
        CancellationToken cancellationToken);

    Task<DTOs.AgentExecutionDto> GetAsync(Guid id, CancellationToken cancellationToken);

    Task<PagedResult<DTOs.AgentExecutionSummaryDto>> ListAsync(DTOs.AgentListQuery query,
        CancellationToken cancellationToken);

    IReadOnlyList<DTOs.AgentDefinitionDto> GetDefinitions();
    IReadOnlyList<DTOs.ToolDefinitionDto> GetTools();
}
