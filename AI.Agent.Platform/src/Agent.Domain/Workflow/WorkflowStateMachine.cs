using Agent.Domain.Enums;
using Agent.Domain.Exceptions;

namespace Agent.Domain.Workflow;

/// <summary>
/// Domain rules for workflow transitions. The LLM never sets states directly; tools request
/// transitions and this state machine rejects any transition that would bypass a mandatory step.
/// </summary>
public static class WorkflowStateMachine
{
    private static readonly HashSet<WorkflowState> TransactionOutcomes =
    [
        WorkflowState.TransactionCompleted,
        WorkflowState.PendingPayment,
        WorkflowState.TransactionStatusUnknown,
        WorkflowState.Failed,
    ];

    public static bool IsTerminal(WorkflowState state) => state is
        WorkflowState.TransactionCompleted or WorkflowState.Failed or WorkflowState.Cancelled or WorkflowState.Expired;

    public static bool CanTransition(WorkflowState from, WorkflowState to)
    {
        if (from == to) return true;

        // A transaction can only start from an awaiting-confirmation state.
        if (to == WorkflowState.TransactionExecuting)
            return from == WorkflowState.AwaitingConfirmation;

        // While a transaction executes only an outcome may follow.
        if (from == WorkflowState.TransactionExecuting)
            return TransactionOutcomes.Contains(to);

        // Transaction outcomes are only reachable through execution or reconciliation.
        if (to is WorkflowState.TransactionCompleted or WorkflowState.PendingPayment or WorkflowState.TransactionStatusUnknown)
            return from is WorkflowState.TransactionExecuting or WorkflowState.PendingPayment or WorkflowState.TransactionStatusUnknown;

        // An unknown transaction must be reconciled before anything else happens (except escalation).
        if (from == WorkflowState.TransactionStatusUnknown)
            return to is WorkflowState.Failed or WorkflowState.RequiresHumanIntervention;

        // Expired workflows cannot be resumed.
        if (from == WorkflowState.Expired)
            return false;

        return true;
    }

    public static void EnsureCanTransition(WorkflowState from, WorkflowState to)
    {
        if (!CanTransition(from, to))
            throw new WorkflowTransitionException(from, to);
    }
}
