using Platform.Domain.Common;
using Platform.Shared.Primitives;

namespace Platform.Domain.Conversations;

/// <summary>
/// A long-running, multi-turn form-filling session. The extracted form, the per-field evidence and
/// the transcript are persisted together so a conversation can be resumed without trusting the
/// model's memory. Confirmed values are never discarded by a later turn.
/// </summary>
public sealed class Conversation : ConcurrencyEntity
{
    private Conversation()
    {
    }

    public Conversation(WorkflowType workflow, InputSource inputType, Guid? userId)
    {
        Workflow = workflow;
        InputType = inputType;
        UserId = userId;
        Status = ConversationStatus.Active;
        FormJson = "{}";
        FieldStateJson = "{}";
        WarningsJson = "[]";
    }

    public WorkflowType Workflow { get; private set; }
    public ConversationStatus Status { get; private set; }
    public InputSource InputType { get; private set; }
    public Guid? UserId { get; private set; }

    /// <summary>Typed form values only. Never contains placeholder or invented values.</summary>
    public string FormJson { get; private set; } = "{}";

    /// <summary>Per-field value/status/source/confidence. This is the source of truth for the JSON panel.</summary>
    public string FieldStateJson { get; private set; } = "{}";

    public string WarningsJson { get; private set; } = "[]";
    public string? PendingFieldPath { get; private set; }
    public string? PendingQuestion { get; private set; }
    public string? Summary { get; private set; }
    public bool IsConfirmed { get; private set; }
    public DateTime? ConfirmedAtUtc { get; private set; }
    public Guid? ConfirmedByUserId { get; private set; }

    public Guid? WorkflowExecutionId { get; private set; }
    public Guid? LastAIProcessingLogId { get; private set; }
    public Guid? ResultId { get; private set; }
    public string? ResultType { get; private set; }
    public DateTime? CompletedAtUtc { get; private set; }

    public ICollection<ConversationMessage> Messages { get; private set; } = new List<ConversationMessage>();

    public void ApplyState(string formJson, string fieldStateJson, string warningsJson, ConversationStatus status,
        string? pendingFieldPath, string? pendingQuestion, string? summary, Guid? lastAiProcessingLogId)
    {
        FormJson = string.IsNullOrWhiteSpace(formJson) ? "{}" : formJson;
        FieldStateJson = string.IsNullOrWhiteSpace(fieldStateJson) ? "{}" : fieldStateJson;
        WarningsJson = string.IsNullOrWhiteSpace(warningsJson) ? "[]" : warningsJson;
        Status = status;
        PendingFieldPath = pendingFieldPath;
        PendingQuestion = pendingQuestion;
        Summary = summary;
        if (lastAiProcessingLogId.HasValue)
        {
            LastAIProcessingLogId = lastAiProcessingLogId;
        }

        Touch("system");
    }

    public void MarkConfirmed(string source)
    {
        IsConfirmed = true;
        ConfirmedAtUtc = DateTime.UtcNow;
        Summary = string.IsNullOrWhiteSpace(Summary) ? source : Summary;
        Touch("system");
    }

    public void RevokeConfirmation()
    {
        if (!IsConfirmed)
        {
            return;
        }

        IsConfirmed = false;
        ConfirmedAtUtc = null;
        ConfirmedByUserId = null;
        Touch("system");
    }

    public void LinkExecution(Guid executionId) => WorkflowExecutionId = executionId;

    public void AddMessage(ConversationMessage message) => Messages.Add(message);

    public void Complete(Guid resultId, string resultType)
    {
        ResultId = resultId;
        ResultType = resultType;
        Status = ConversationStatus.Completed;
        CompletedAtUtc = DateTime.UtcNow;
        Touch("system");
    }

    public void Cancel(string reason)
    {
        Status = ConversationStatus.Cancelled;
        Summary = string.IsNullOrWhiteSpace(reason) ? "Conversation cancelled." : reason.Trim();
        CompletedAtUtc = DateTime.UtcNow;
        Touch("system");
    }
}

public sealed class ConversationMessage : Entity
{
    private ConversationMessage()
    {
    }

    public ConversationMessage(Guid conversationId, ConversationRole role, string content, int sequence,
        InputSource? inputType = null, bool isMock = false)
    {
        ConversationId = conversationId;
        Role = role;
        Content = Guard.NotBlank(content, nameof(content));
        Sequence = sequence;
        InputType = inputType;
        IsMock = isMock;
        CreatedAtUtc = DateTime.UtcNow;
    }

    public Guid ConversationId { get; private set; }
    public ConversationRole Role { get; private set; }
    public string Content { get; private set; } = string.Empty;
    public int Sequence { get; private set; }
    public InputSource? InputType { get; private set; }
    public bool IsMock { get; private set; }
    public string? ExtractionJson { get; private set; }
    public string? UpdatedFieldsJson { get; private set; }
    public string? MissingFieldsJson { get; private set; }
    public string? Question { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }

    public Conversation Conversation { get; private set; } = null!;

    public void AttachExtraction(string? extractionJson, IEnumerable<string> updatedFields,
        IEnumerable<string> missingFields, string? question)
    {
        ExtractionJson = extractionJson;
        UpdatedFieldsJson = System.Text.Json.JsonSerializer.Serialize(updatedFields);
        MissingFieldsJson = System.Text.Json.JsonSerializer.Serialize(missingFields);
        Question = question;
    }
}
