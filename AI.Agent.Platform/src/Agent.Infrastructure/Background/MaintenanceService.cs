using Agent.Application.Abstractions;
using Agent.Domain.Enums;
using Agent.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Agent.Infrastructure.Background;

public sealed class MaintenanceOptions
{
    public const string Section = "Maintenance";
    public int IntervalSeconds { get; set; } = 300;
    /// <summary>Conversation messages and tool logs older than this are deleted (data minimisation).</summary>
    public int RetentionDays { get; set; } = 90;
    public int ReconcileAfterSeconds { get; set; } = 60;
}

/// <summary>
/// Periodic jobs: expire sessions/confirmations, reconcile transactions with unknown outcome,
/// enforce data retention. Runs per tenant with an explicit tenant context.
/// </summary>
public sealed class MaintenanceService(IServiceScopeFactory scopes, IOptions<MaintenanceOptions> options, ILogger<MaintenanceService> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await Task.Delay(TimeSpan.FromSeconds(15), stoppingToken);
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(Math.Max(30, options.Value.IntervalSeconds)));
        do
        {
            try { await RunOnceAsync(stoppingToken); }
            catch (Exception ex) when (ex is not OperationCanceledException) { logger.LogError(ex, "Maintenance run failed"); }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    public async Task RunOnceAsync(CancellationToken ct)
    {
        List<string> tenants;
        using (var scope = scopes.CreateScope())
            tenants = await scope.ServiceProvider.GetRequiredService<AgentDbContext>().Tenants.Where(t => t.IsActive).Select(t => t.Id).ToListAsync(ct);

        foreach (var tenantId in tenants)
        {
            using var scope = scopes.CreateScope();
            scope.ServiceProvider.GetRequiredService<ITenantContext>().Set(tenantId);
            var db = scope.ServiceProvider.GetRequiredService<AgentDbContext>();
            var now = DateTime.UtcNow;

            var expired = await db.Conversations.Where(c => c.Status == ConversationStatus.Active && c.ExpiresAt < now).Take(500).ToListAsync(ct);
            foreach (var c in expired) c.Status = ConversationStatus.Expired;
            var expiredIds = expired.Select(c => c.Id).ToList();
            var workflows = await db.WorkflowInstances.Where(w => expiredIds.Contains(w.ConversationId)
                && w.State != WorkflowState.TransactionExecuting && w.State != WorkflowState.TransactionStatusUnknown
                && w.State != WorkflowState.PendingPayment).ToListAsync(ct);
            foreach (var w in workflows) { w.State = WorkflowState.Expired; w.PendingConfirmationId = null; }

            var confirmations = await db.ConfirmationRecords.Where(c => c.Status == ConfirmationStatus.Pending && c.ExpiresAt < now).ToListAsync(ct);
            foreach (var c in confirmations) c.Status = ConfirmationStatus.Expired;

            await db.IdempotencyRecords.Where(r => r.ExpiresAt < now).ExecuteDeleteIfRelationalAsync(db, ct);
            var cutoff = now.AddDays(-options.Value.RetentionDays);
            await db.ConversationMessages.Where(m => m.CreatedAt < cutoff).ExecuteDeleteIfRelationalAsync(db, ct);
            await db.ToolExecutionLogs.Where(m => m.CreatedAt < cutoff).ExecuteDeleteIfRelationalAsync(db, ct);
            await db.SaveChangesAsync(ct);

            var transactions = scope.ServiceProvider.GetRequiredService<ITransactionService>();
            var threshold = now.AddSeconds(-options.Value.ReconcileAfterSeconds);
            var unknown = await db.BookingTransactions.AsNoTracking()
                .Where(t => (t.Status == TransactionStatus.Unknown || t.Status == TransactionStatus.Executing) && t.UpdatedAt < threshold)
                .Take(50).ToListAsync(ct);
            foreach (var tx in unknown)
            {
                var result = await transactions.ReconcileAsync(tx, ct);
                if (result is null) continue;
                var wf = await db.WorkflowInstances.FirstOrDefaultAsync(w => w.ConversationId == tx.ConversationId, ct);
                if (wf is { State: WorkflowState.TransactionStatusUnknown or WorkflowState.TransactionExecuting })
                {
                    wf.State = result.Status switch
                    {
                        TransactionStatus.Completed => WorkflowState.TransactionCompleted,
                        TransactionStatus.PendingPayment => WorkflowState.PendingPayment,
                        TransactionStatus.Failed => WorkflowState.Failed,
                        _ => wf.State,
                    };
                    wf.LastTransactionReference = result.ExternalReference ?? wf.LastTransactionReference;
                    await db.SaveChangesAsync(ct);
                }
            }

            if (expired.Count + confirmations.Count + unknown.Count > 0)
                logger.LogInformation("Maintenance for tenant {Tenant}: {Expired} sessions expired, {Confirmations} confirmations expired, {Reconciled} transactions reconciled",
                    tenantId, expired.Count, confirmations.Count, unknown.Count);
        }
    }
}

internal static class QueryableExtensions
{
    /// <summary>ExecuteDelete is not supported by the in-memory provider used in tests.</summary>
    public static async Task ExecuteDeleteIfRelationalAsync<T>(this IQueryable<T> query, DbContext db, CancellationToken ct) where T : class
    {
        if (db.Database.IsRelational()) await query.ExecuteDeleteAsync(ct);
        else db.RemoveRange(await query.ToListAsync(ct));
    }
}
