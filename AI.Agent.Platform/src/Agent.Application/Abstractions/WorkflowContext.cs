using System.Text.Json;
using Agent.Domain.Enums;
using Agent.Domain.Workflow;

namespace Agent.Application.Abstractions;

/// <summary>
/// In-memory, change-tracked view of a <see cref="Domain.Entities.WorkflowInstance"/> used during a turn.
/// Tools record collected information here; the platform persists it. Changing collected data while a
/// confirmation is pending invalidates that confirmation.
/// </summary>
public sealed class WorkflowContext
{
    private readonly Dictionary<string, string> _data;

    public WorkflowContext(Guid conversationId, string agentKey, WorkflowState state, IDictionary<string, string>? data = null)
    {
        ConversationId = conversationId;
        AgentKey = agentKey;
        State = state;
        _data = data is null ? new(StringComparer.OrdinalIgnoreCase) : new(data, StringComparer.OrdinalIgnoreCase);
    }

    public Guid ConversationId { get; }
    public string AgentKey { get; }
    public WorkflowState State { get; private set; }
    public string? Intent { get; private set; }
    public string? VerifiedSubjectId { get; private set; }
    public string? VerifiedSubjectType { get; private set; }
    public Guid? PendingConfirmationId { get; private set; }
    public string? LastTransactionReference { get; private set; }
    public bool IsDirty { get; private set; }
    /// <summary>True when collected data changed while a confirmation was pending.</summary>
    public bool ConfirmationInvalidated { get; private set; }

    public IReadOnlyDictionary<string, string> Data => _data;
    public bool IsIdentityVerified => !string.IsNullOrEmpty(VerifiedSubjectId);

    public string? Get(string key) => _data.TryGetValue(key, out var v) ? v : null;

    public void Set(string key, string? value)
    {
        var existing = Get(key);
        if (existing == value) return;
        if (value is null) _data.Remove(key); else _data[key] = value;
        IsDirty = true;
        if (PendingConfirmationId is not null) ConfirmationInvalidated = true;
    }

    public void SetIntent(string intent)
    {
        if (Intent == intent) return;
        Intent = intent;
        IsDirty = true;
        if (State == WorkflowState.Initialized) TransitionTo(WorkflowState.IntentIdentified);
    }

    public void TransitionTo(WorkflowState next)
    {
        if (State == next) return;
        WorkflowStateMachine.EnsureCanTransition(State, next);
        State = next;
        IsDirty = true;
    }

    /// <summary>Moves forward only if the transition is allowed; used for informational progress states.</summary>
    public void Advance(WorkflowState next)
    {
        if (State is WorkflowState.AwaitingConfirmation or WorkflowState.TransactionExecuting
            or WorkflowState.PendingPayment or WorkflowState.TransactionStatusUnknown) return;
        if (WorkflowStateMachine.CanTransition(State, next)) TransitionTo(next);
    }

    public void MarkIdentityVerified(string subjectId, string subjectType)
    {
        VerifiedSubjectId = subjectId;
        VerifiedSubjectType = subjectType;
        IsDirty = true;
        Advance(WorkflowState.IdentityVerified);
    }

    public void SetPendingConfirmation(Guid? confirmationId)
    {
        PendingConfirmationId = confirmationId;
        ConfirmationInvalidated = false;
        IsDirty = true;
    }

    public void SetTransactionReference(string reference)
    {
        LastTransactionReference = reference;
        IsDirty = true;
    }

    public string SerializeData() => JsonSerializer.Serialize(_data);

    internal void Restore(string? intent, string? subjectId, string? subjectType, Guid? pendingConfirmationId, string? lastReference)
    {
        Intent = intent;
        VerifiedSubjectId = subjectId;
        VerifiedSubjectType = subjectType;
        PendingConfirmationId = pendingConfirmationId;
        LastTransactionReference = lastReference;
        IsDirty = false;
        ConfirmationInvalidated = false;
    }

    internal void ClearDirty()
    {
        IsDirty = false;
        ConfirmationInvalidated = false;
    }
}
