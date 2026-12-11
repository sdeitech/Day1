using System.Text.RegularExpressions;
using Agent.Application.Abstractions;
using Agent.Clinic.Integration;
using Agent.Domain.Enums;
using Agent.Shared.Common;
using Microsoft.Extensions.Options;

namespace Agent.Clinic;

/// <summary>
/// Approved emergency escalation protocol: possible emergencies short-circuit the booking flow, show the
/// emergency number and create an Emergency-priority handover. The keyword list must be reviewed by the
/// clinic's clinical governance team before production use.
/// </summary>
public sealed partial class EmergencyGuard(IOptions<ClinicOptions> options) : IConversationGuard
{
    public string AgentType => ClinicAgent.Type;
    public int Order => 1;

    public Task<GuardResult> CheckAsync(GuardContext context, CancellationToken ct)
    {
        if (!EmergencyRegex().IsMatch(context.Message)) return Task.FromResult(GuardResult.Pass);

        var number = options.Value.EmergencyNumber;
        var message = $"What you describe could be a medical emergency. Please call {number} or go to the nearest emergency department right now. " +
                      "I can't help with emergencies in this chat, but I've alerted our clinic team.";
        return Task.FromResult(new GuardResult
        {
            ShortCircuitMessage = message,
            RequestHandover = true,
            HandoverPriority = HandoverPriority.Emergency,
            HandoverReason = "Possible medical emergency detected by guardrail.",
            Blocks = [new UiBlock(UiBlockTypes.Emergency, "Possible emergency", new { message = $"Call {number} now or go to the nearest emergency department.", phone = number })],
        });
    }

    [GeneratedRegex(@"\b(chest pain|heart attack|can'?t breathe|cannot breathe|trouble breathing|difficulty breathing|short(ness)? of breath|stroke|face (is )?drooping|slurred speech|unconscious|passed out|not breathing|severe bleeding|bleeding (heavily|a lot)|overdose|poison(ed|ing)|suicid\w*|kill myself|end my life|self[- ]harm|seizure|anaphyla\w*|severe allergic)\b", RegexOptions.IgnoreCase)]
    private static partial Regex EmergencyRegex();
}

/// <summary>Reconciles appointment transactions with unknown outcome via the clinic system's idempotency lookup.</summary>
public sealed class ClinicTransactionReconciler(IClinicApiClient api) : ITransactionReconciler
{
    public string AgentType => ClinicAgent.Type;

    public bool CanReconcile(TransactionKind kind) =>
        kind is TransactionKind.Appointment or TransactionKind.AppointmentReschedule or TransactionKind.AppointmentCancellation;

    public async Task<ReconciliationResult?> ReconcileAsync(Domain.Entities.BookingTransaction transaction, CancellationToken ct)
    {
        var appointment = await api.FindByIdempotencyKeyAsync(transaction.IdempotencyKey, ct);
        return appointment is null ? null : new ReconciliationResult(true, appointment.Id, appointment.Status, System.Text.Json.JsonSerializer.Serialize(appointment));
    }
}
