using Platform.Domain.Common;
using Platform.Shared.Primitives;

namespace Platform.Domain.Agents;

/// <summary>
/// Persistent workflow state machine. The orchestration engine writes every state transition so an
/// execution remains traceable after the HTTP request completes.
/// </summary>
public sealed class WorkflowExecution : Entity
{
    private WorkflowExecution()
    {
    }

    public WorkflowExecution(string inputHash, int inputLength, InputSource inputType, bool isMock,
        Guid? userId, string? correlationId)
    {
        InputHash = Guard.NotBlank(inputHash, nameof(inputHash));
        InputLength = inputLength;
        InputType = inputType;
        IsMock = isMock;
        UserId = userId;
        CorrelationId = correlationId;
        Status = WorkflowStatus.InputReceived;
        StartedAtUtc = DateTime.UtcNow;
    }

    public WorkflowType? Workflow { get; private set; }
    public string Intent { get; private set; } = "unknown";
    public InputSource InputType { get; private set; }
    public WorkflowStatus Status { get; private set; }
    public string InputHash { get; private set; } = string.Empty;
    public int InputLength { get; private set; }
    public bool IsMock { get; private set; }
    public string? ResultJson { get; private set; }
    public string? Summary { get; private set; }
    public string? ErrorCode { get; private set; }
    public string? ErrorMessage { get; private set; }
    public Guid? UserId { get; private set; }
    public string? CorrelationId { get; private set; }
    public DateTime StartedAtUtc { get; private set; }
    public DateTime? CompletedAtUtc { get; private set; }
    public bool RequiresHumanApproval { get; private set; } = true;

    public ICollection<AgentExecutionLog> AgentLogs { get; private set; } = new List<AgentExecutionLog>();
    public ICollection<ToolExecutionLog> ToolLogs { get; private set; } = new List<ToolExecutionLog>();

    public void IdentifyIntent(WorkflowType workflow, string intent, bool isMock)
    {
        Workflow = workflow;
        Intent = intent;
        IsMock = isMock;
        Status = WorkflowStatus.IntentIdentified;
    }

    public void SetStatus(WorkflowStatus status)
    {
        Status = status;
        if (status is WorkflowStatus.PendingHumanReview or WorkflowStatus.Completed or
            WorkflowStatus.NeedsClarification or WorkflowStatus.Failed)
        {
            CompletedAtUtc = DateTime.UtcNow;
        }
    }

    public void SetMock(bool isMock) => IsMock = isMock;

    public void Succeed(string resultJson, string summary)
    {
        ResultJson = resultJson;
        Summary = summary;
        Status = WorkflowStatus.PendingHumanReview;
        RequiresHumanApproval = true;
        CompletedAtUtc = DateTime.UtcNow;
    }

    public void Clarify(string summary)
    {
        Summary = summary;
        Status = WorkflowStatus.NeedsClarification;
        CompletedAtUtc = DateTime.UtcNow;
    }

    public void Fail(string code, string message)
    {
        ErrorCode = code;
        ErrorMessage = message.Length > 1000 ? message[..1000] : message;
        Status = WorkflowStatus.Failed;
        CompletedAtUtc = DateTime.UtcNow;
    }
}

public sealed class AgentExecutionLog : Entity
{
    private AgentExecutionLog()
    {
    }

    public AgentExecutionLog(Guid workflowExecutionId, string agentName, int sequence)
    {
        WorkflowExecutionId = workflowExecutionId;
        AgentName = Guard.NotBlank(agentName, nameof(agentName));
        Sequence = sequence;
        Status = AgentRunStatus.Pending;
        StartedAtUtc = DateTime.UtcNow;
    }

    public Guid WorkflowExecutionId { get; private set; }
    public string AgentName { get; private set; } = string.Empty;
    public int Sequence { get; private set; }
    public AgentRunStatus Status { get; private set; }
    public string? Detail { get; private set; }
    public DateTime StartedAtUtc { get; private set; }
    public DateTime? CompletedAtUtc { get; private set; }
    public WorkflowExecution WorkflowExecution { get; private set; } = null!;

    public void Start() => Status = AgentRunStatus.Running;

    public void Complete(string detail)
    {
        Status = AgentRunStatus.Completed;
        Detail = detail;
        CompletedAtUtc = DateTime.UtcNow;
    }

    public void Fail(string detail)
    {
        Status = AgentRunStatus.Failed;
        Detail = detail;
        CompletedAtUtc = DateTime.UtcNow;
    }

    public void Skip(string detail)
    {
        Status = AgentRunStatus.Skipped;
        Detail = detail;
        CompletedAtUtc = DateTime.UtcNow;
    }
}

public sealed class ToolExecutionLog : Entity
{
    private ToolExecutionLog()
    {
    }

    public ToolExecutionLog(Guid workflowExecutionId, string toolName, string argumentsSummary)
    {
        WorkflowExecutionId = workflowExecutionId;
        ToolName = Guard.NotBlank(toolName, nameof(toolName));
        ArgumentsSummary = argumentsSummary;
        Status = AgentRunStatus.Running;
        StartedAtUtc = DateTime.UtcNow;
    }

    public Guid WorkflowExecutionId { get; private set; }
    public string ToolName { get; private set; } = string.Empty;
    public string ArgumentsSummary { get; private set; } = string.Empty;
    public AgentRunStatus Status { get; private set; }
    public string? ResultSummary { get; private set; }
    public DateTime StartedAtUtc { get; private set; }
    public DateTime? CompletedAtUtc { get; private set; }
    public WorkflowExecution WorkflowExecution { get; private set; } = null!;

    public void Start() => Status = AgentRunStatus.Running;

    public void Complete(string resultSummary)
    {
        Status = AgentRunStatus.Completed;
        ResultSummary = resultSummary;
        CompletedAtUtc = DateTime.UtcNow;
    }

    public void Fail(string resultSummary)
    {
        Status = AgentRunStatus.Failed;
        ResultSummary = resultSummary;
        CompletedAtUtc = DateTime.UtcNow;
    }
}
