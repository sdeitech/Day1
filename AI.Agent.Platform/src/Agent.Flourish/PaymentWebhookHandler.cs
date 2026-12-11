using System.Text.Json;
using Agent.Application.Abstractions;
using Agent.Domain.Entities;
using Agent.Domain.Enums;
using Agent.Flourish.Integration;
using Agent.Shared.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Agent.Flourish;

public sealed record PaymentWebhookEvent(string EventId, string SessionId, string OrderId, string Status, string TenantId);

public enum WebhookOutcome { Processed, Duplicate, InvalidSignature, Invalid }

/// <summary>
/// Verifies and applies payment-provider webhooks (HMAC-SHA256 over the raw body, replay protection via
/// idempotency records). Only a verified webhook can move an order from pending_payment to paid.
/// </summary>
public sealed class PaymentWebhookHandler(
    IFlourishApiClient api,
    IAgentDbContext db,
    ITenantContext tenant,
    IAuditService audit,
    IOptions<FlourishOptions> options,
    ILogger<PaymentWebhookHandler> logger)
{
    public static string Sign(string secret, string body) => Hashing.HmacSha256(secret, body);

    public async Task<WebhookOutcome> HandleAsync(string rawBody, string? signature, CancellationToken ct)
    {
        var secret = options.Value.WebhookSecret;
        if (string.IsNullOrWhiteSpace(secret) || string.IsNullOrWhiteSpace(signature)
            || !Hashing.FixedTimeEquals(Sign(secret, rawBody), signature.Trim().ToLowerInvariant()))
        {
            logger.LogWarning("Rejected payment webhook with invalid signature");
            return WebhookOutcome.InvalidSignature;
        }

        PaymentWebhookEvent? evt;
        try { evt = JsonSerializer.Deserialize<PaymentWebhookEvent>(rawBody, JsonDefaults.Web); }
        catch (JsonException) { return WebhookOutcome.Invalid; }
        if (evt is null || string.IsNullOrWhiteSpace(evt.TenantId) || string.IsNullOrWhiteSpace(evt.OrderId)) return WebhookOutcome.Invalid;

        tenant.Set(evt.TenantId);
        if (await db.IdempotencyRecords.AnyAsync(r => r.Scope == "payment-webhook" && r.Key == evt.EventId, ct)) return WebhookOutcome.Duplicate;
        db.IdempotencyRecords.Add(new IdempotencyRecord
        {
            TenantId = evt.TenantId, Scope = "payment-webhook", Key = evt.EventId, RequestHash = Hashing.Sha256(rawBody),
            Status = IdempotencyStatus.Completed, ExpiresAt = DateTime.UtcNow.AddDays(30),
        });

        var session = await api.GetPaymentSessionAsync(evt.SessionId, ct);
        if (session is null || session.OrderId != evt.OrderId) return WebhookOutcome.Invalid;

        var tx = await db.BookingTransactions.FirstOrDefaultAsync(t => t.ExternalReference == evt.OrderId && t.Kind == TransactionKind.Order, ct);
        var workflow = tx is null ? null : await db.WorkflowInstances.FirstOrDefaultAsync(w => w.ConversationId == tx.ConversationId, ct);

        if (evt.Status == "succeeded")
        {
            await api.MarkPaidAsync(evt.OrderId, evt.SessionId, ct);
            if (tx is not null) { tx.Status = TransactionStatus.Completed; tx.CompletedAt = DateTime.UtcNow; tx.UpdatedAt = DateTime.UtcNow; }
            if (workflow is { State: WorkflowState.PendingPayment }) workflow.State = WorkflowState.TransactionCompleted;
            if (tx is not null)
            {
                var conversation = await db.Conversations.FirstAsync(c => c.Id == tx.ConversationId, ct);
                conversation.MessageCount++;
                db.ConversationMessages.Add(new ConversationMessage
                {
                    TenantId = evt.TenantId, ConversationId = conversation.Id, Role = MessageRole.Assistant, Sequence = conversation.MessageCount,
                    Content = $"Payment received — order {evt.OrderId} is now confirmed{(tx.IsDemo ? " (DEMO)" : string.Empty)}. Thank you!",
                });
            }
        }
        else
        {
            if (workflow is { State: WorkflowState.PendingPayment })
                logger.LogInformation("Payment {Status} for order {Order}; order remains pending payment", evt.Status, evt.OrderId);
        }
        await db.SaveChangesAsync(ct);
        await audit.LogAsync($"payment.{evt.Status}", "Order", evt.OrderId, new { evt.SessionId, evt.EventId }, ct);
        return WebhookOutcome.Processed;
    }
}
