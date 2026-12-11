using Agent.Application.Abstractions;
using Agent.Domain.Entities;
using Agent.Domain.Enums;
using Agent.Shared.Common;
using Agent.Shared.Security;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Agent.Application.Services;

/// <summary>
/// Executes confirmed business transactions exactly once:
/// persistent idempotency key (unique index) → duplicate prevention; timeouts → status reconciliation
/// instead of blind retry; every attempt is audited.
/// </summary>
public sealed class TransactionService(
    IAgentDbContext db,
    IConfirmationService confirmations,
    IAgentConfigurationService configurations,
    IEnumerable<ITransactionReconciler> reconcilers,
    IAuditService audit,
    ILogger<TransactionService> logger) : ITransactionService
{
    private static readonly TimeSpan ExecutionTimeout = TimeSpan.FromSeconds(30);

    public static string BuildIdempotencyKey(string tenantId, Guid confirmationId) =>
        "tx_" + Hashing.Sha256($"{tenantId}:{confirmationId}")[..40];

    public async Task<TransactionExecutionResult> ExecuteAsync(ToolContext context, TransactionRequest request,
        Func<string, CancellationToken, Task<(string Reference, string ResponseJson, TransactionStatus Status)>> execute,
        CancellationToken ct)
    {
        var key = BuildIdempotencyKey(context.TenantId, request.Confirmation.Id);

        var existing = await db.BookingTransactions.FirstOrDefaultAsync(t => t.IdempotencyKey == key, ct);
        if (existing is not null) return await ResolveExistingAsync(existing, ct);

        var tx = new BookingTransaction
        {
            TenantId = context.TenantId,
            ConversationId = context.ConversationId,
            AgentKey = context.Agent.Key,
            Kind = request.Kind,
            Status = TransactionStatus.Executing,
            IdempotencyKey = key,
            ConfirmationRecordId = request.Confirmation.Id,
            RequestHash = request.Confirmation.PayloadHash,
            Amount = request.Amount,
            Currency = request.Currency,
            IsDemo = context.IsDemo,
            Attempts = 1,
        };
        db.BookingTransactions.Add(tx);
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException)
        {
            // Another request inserted the same idempotency key concurrently.
            db.BookingTransactions.Entry(tx).State = EntityState.Detached;
            var winner = await db.BookingTransactions.AsNoTracking().FirstAsync(t => t.IdempotencyKey == key, ct);
            return await ResolveExistingAsync(winner, ct);
        }

        context.Workflow.TransitionTo(WorkflowState.TransactionExecuting);
        await audit.LogAsync("transaction.started", nameof(BookingTransaction), tx.Id.ToString(), new { kind = tx.Kind.ToString(), isDemo = tx.IsDemo }, ct);

        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(ExecutionTimeout);
            var (reference, responseJson, status) = await execute(key, timeout.Token);

            tx.Status = status == TransactionStatus.PendingPayment ? TransactionStatus.PendingPayment : TransactionStatus.Completed;
            tx.ExternalReference = reference;
            tx.ResponseJson = SensitiveDataMasker.Truncate(responseJson, 4000);
            tx.CompletedAt = tx.Status == TransactionStatus.Completed ? DateTime.UtcNow : null;
            tx.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync(CancellationToken.None);

            context.Workflow.TransitionTo(tx.Status == TransactionStatus.PendingPayment ? WorkflowState.PendingPayment : WorkflowState.TransactionCompleted);
            context.Workflow.SetTransactionReference(reference);
            context.Workflow.SetPendingConfirmation(null);
            await confirmations.MarkExecutedAsync(request.Confirmation, CancellationToken.None);
            await audit.LogAsync("transaction.completed", nameof(BookingTransaction), tx.Id.ToString(), new { reference, status = tx.Status.ToString() }, CancellationToken.None);
            return new(tx.Status, reference, tx.ResponseJson, null, false);
        }
        catch (BusinessRuleException ex)
        {
            await FailAsync(context, request, tx, ex.Message);
            return new(TransactionStatus.Failed, null, null, ex.Message, false);
        }
        catch (Exception ex) when (ex is OperationCanceledException or HttpRequestException or TimeoutException)
        {
            // Outcome unknown: the request may have reached the business system. Never retry blindly.
            logger.LogWarning(ex, "Transaction {TransactionId} outcome unknown; reconciling", tx.Id);
            tx.Status = TransactionStatus.Unknown;
            tx.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync(CancellationToken.None);
            context.Workflow.TransitionTo(WorkflowState.TransactionStatusUnknown);
            await confirmations.MarkExecutedAsync(request.Confirmation, CancellationToken.None);

            var reconciled = await ReconcileAsync(tx, CancellationToken.None);
            if (reconciled is { Status: TransactionStatus.Completed or TransactionStatus.PendingPayment })
            {
                context.Workflow.TransitionTo(reconciled.Status == TransactionStatus.PendingPayment ? WorkflowState.PendingPayment : WorkflowState.TransactionCompleted);
                context.Workflow.SetTransactionReference(reconciled.ExternalReference!);
                context.Workflow.SetPendingConfirmation(null);
                return reconciled;
            }
            if (reconciled is { Status: TransactionStatus.Failed })
            {
                context.Workflow.TransitionTo(WorkflowState.Failed);
                context.Workflow.SetPendingConfirmation(null);
                return reconciled;
            }
            return new(TransactionStatus.Unknown, null, null,
                "The booking system did not confirm in time. We are verifying the status; please do not book again.", false);
        }
    }

    public async Task<TransactionExecutionResult?> ReconcileAsync(BookingTransaction transaction, CancellationToken ct)
    {
        var tracked = await db.BookingTransactions.FirstAsync(t => t.Id == transaction.Id, ct);
        if (tracked.Status is not (TransactionStatus.Unknown or TransactionStatus.Executing)) return Map(tracked, true);

        var agent = await configurations.FindAsync(tracked.AgentKey, ct);
        var reconciler = agent is null ? null : reconcilers.FirstOrDefault(r => r.AgentType == agent.AgentType && r.CanReconcile(tracked.Kind));
        if (reconciler is null) return null;

        ReconciliationResult? result;
        try
        {
            result = await reconciler.ReconcileAsync(tracked, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
        {
            logger.LogWarning(ex, "Reconciliation failed for transaction {TransactionId}", tracked.Id);
            return null; // still unknown – retried later by the background reconciler
        }

        tracked.Attempts++;
        tracked.UpdatedAt = DateTime.UtcNow;
        if (result is null)
        {
            // The business system has no record: the request never arrived. Safe to mark failed.
            tracked.Status = TransactionStatus.Failed;
            tracked.ErrorMessage = "Not received by the business system.";
        }
        else if (result.Completed)
        {
            tracked.Status = result.Status == "pending_payment" ? TransactionStatus.PendingPayment : TransactionStatus.Completed;
            tracked.ExternalReference = result.ExternalReference;
            tracked.ResponseJson = result.ResponseJson;
            tracked.CompletedAt = DateTime.UtcNow;
        }
        else
        {
            tracked.Status = TransactionStatus.Failed;
            tracked.ErrorMessage = result.Status;
        }
        await db.SaveChangesAsync(ct);
        await audit.LogAsync("transaction.reconciled", nameof(BookingTransaction), tracked.Id.ToString(), new { status = tracked.Status.ToString() }, ct);
        return Map(tracked, false);
    }

    public Task<BookingTransaction?> FindByReferenceAsync(string reference, CancellationToken ct) =>
        db.BookingTransactions.FirstOrDefaultAsync(t => t.ExternalReference == reference, ct);

    private async Task<TransactionExecutionResult> ResolveExistingAsync(BookingTransaction existing, CancellationToken ct)
    {
        if (existing.Status is TransactionStatus.Unknown or TransactionStatus.Executing)
            return await ReconcileAsync(existing, ct) ?? Map(existing, true);
        return Map(existing, true);
    }

    private async Task FailAsync(ToolContext context, TransactionRequest request, BookingTransaction tx, string message)
    {
        tx.Status = TransactionStatus.Failed;
        tx.ErrorMessage = SensitiveDataMasker.Truncate(message, 500);
        tx.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(CancellationToken.None);
        context.Workflow.TransitionTo(WorkflowState.Failed);
        context.Workflow.SetPendingConfirmation(null);
        await confirmations.MarkExecutedAsync(request.Confirmation, CancellationToken.None);
        await audit.LogAsync("transaction.failed", nameof(BookingTransaction), tx.Id.ToString(), new { error = tx.ErrorMessage }, CancellationToken.None);
    }

    private static TransactionExecutionResult Map(BookingTransaction tx, bool duplicate) =>
        new(tx.Status, tx.ExternalReference, tx.ResponseJson, tx.ErrorMessage, duplicate);
}
