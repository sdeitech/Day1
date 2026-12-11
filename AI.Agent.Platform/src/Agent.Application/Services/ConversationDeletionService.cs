using Agent.Application.Abstractions;
using Agent.Domain.Enums;
using Agent.Domain.Exceptions;
using Agent.Shared.Common;
using Microsoft.EntityFrameworkCore;

namespace Agent.Application.Services;

public sealed record ConversationDeletionResult(Guid ConversationId, int Messages, int ToolLogs, int Confirmations, int Handovers, int Feedback, int TransactionsKept);

public interface IConversationDeletionService
{
    /// <summary>
    /// Permanently deletes a conversation and its chat data. Booking/order records are retained (audit, reconciliation)
    /// but unlinked from the deleted chat. Customers may delete only their own conversations; admins any in their tenant.
    /// </summary>
    Task<ConversationDeletionResult> DeleteAsync(Guid conversationId, bool asAdmin, CancellationToken ct);
}

public sealed class ConversationDeletionService(
    IAgentDbContext db,
    ICurrentUser user,
    ISessionStateService sessions,
    IAuditService audit) : IConversationDeletionService
{
    /// <summary>States where a business transaction is in flight; deleting the chat would lose the user's only view of it.</summary>
    private static readonly WorkflowState[] InFlightStates =
        [WorkflowState.TransactionExecuting, WorkflowState.TransactionStatusUnknown, WorkflowState.PendingPayment];

    public async Task<ConversationDeletionResult> DeleteAsync(Guid conversationId, bool asAdmin, CancellationToken ct)
    {
        // Tenant isolation comes from the global query filter; ownership is checked explicitly.
        var conversation = await db.Conversations.FirstOrDefaultAsync(c => c.Id == conversationId, ct)
                           ?? throw new NotFoundException("Conversation", conversationId.ToString());
        if (asAdmin ? !user.IsInRole(Roles.Admin) : conversation.UserId != user.UserId)
            throw new NotFoundException("Conversation", conversationId.ToString()); // do not reveal existence

        // Never delete while a turn is being processed for this conversation.
        await using var turnLock = await sessions.TryAcquireTurnLockAsync(conversationId, TimeSpan.FromSeconds(30), ct)
                                   ?? throw new ConflictException("This conversation is busy right now. Please try again in a moment.");

        var workflow = await db.WorkflowInstances.FirstOrDefaultAsync(w => w.ConversationId == conversationId, ct);
        if (workflow is not null && InFlightStates.Contains(workflow.State))
            throw new ConflictException(workflow.State == WorkflowState.PendingPayment
                ? "This conversation has an order awaiting payment. Complete or cancel the order before deleting the chat."
                : "A booking in this conversation is still being processed or verified. Please try again later.");

        var messages = await db.ConversationMessages.Where(m => m.ConversationId == conversationId).ToListAsync(ct);
        var sessionsRows = await db.ConversationSessions.Where(s => s.ConversationId == conversationId).ToListAsync(ct);
        var toolLogs = await db.ToolExecutionLogs.Where(t => t.ConversationId == conversationId).ToListAsync(ct);
        var confirmations = await db.ConfirmationRecords.Where(c => c.ConversationId == conversationId).ToListAsync(ct);
        var handovers = await db.HumanHandoverRequests.Where(h => h.ConversationId == conversationId).ToListAsync(ct);
        var feedback = await db.AgentFeedback.Where(f => f.ConversationId == conversationId).ToListAsync(ct);
        var usage = await db.AgentUsageMetrics.Where(u => u.ConversationId == conversationId).ToListAsync(ct);
        var transactions = await db.BookingTransactions.Where(t => t.ConversationId == conversationId).ToListAsync(ct);

        db.ConversationMessages.RemoveRange(messages);
        db.ConversationSessions.RemoveRange(sessionsRows);
        db.ToolExecutionLogs.RemoveRange(toolLogs);
        db.ConfirmationRecords.RemoveRange(confirmations);
        db.HumanHandoverRequests.RemoveRange(handovers);
        db.AgentFeedback.RemoveRange(feedback);
        if (workflow is not null) db.WorkflowInstances.Remove(workflow);

        // Keep analytics and the authoritative booking/order records, but unlink them from the deleted chat.
        foreach (var metric in usage) metric.ConversationId = null;
        foreach (var tx in transactions)
        {
            tx.ConversationId = Guid.Empty;
            tx.UpdatedAt = DateTime.UtcNow;
        }

        db.Conversations.Remove(conversation);
        await db.SaveChangesAsync(ct);

        var result = new ConversationDeletionResult(conversationId, messages.Count, toolLogs.Count, confirmations.Count, handovers.Count, feedback.Count, transactions.Count);
        await audit.LogAsync("conversation.deleted", "Conversation", conversationId.ToString(), new
        {
            deletedBy = asAdmin ? "admin" : "owner",
            agentKey = conversation.AgentKey,
            ownerUserId = conversation.UserId,
            result.Messages, result.ToolLogs, result.Confirmations, result.Handovers, result.Feedback, result.TransactionsKept,
        }, ct);
        return result;
    }
}
