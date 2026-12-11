using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Text.Json;
using Agent.Application.Abstractions;
using Agent.Application.Tools;
using Agent.Clinic.Integration;
using Agent.Domain.Enums;
using Agent.Shared.Common;
using Microsoft.Extensions.Options;

namespace Agent.Clinic.Tools;

internal static class ClinicKeys
{
    public const string AgentType = ClinicAgent.Type;
    public const string PatientId = "patientId";
    public const string PatientFirstName = "patientFirstName";
    public const string Specialty = "specialty";
    public const string ProviderId = "providerId";
    public const string SlotId = "slotId";
    public const string AppointmentTypeId = "appointmentTypeId";
    public const string Reason = "reason";
    public const string AppointmentId = "appointmentId";
    public const string VerificationAttempts = "verificationAttempts";

    public static string Display(DateTime start) => start.ToString("ddd d MMM yyyy, h:mm tt", CultureInfo.InvariantCulture);

    public static object SlotItem(SlotDto s, string? type = null) => new
    {
        slotId = s.SlotId, providerId = s.ProviderId, providerName = s.ProviderName, clinicName = s.ClinicName,
        start = s.Start.ToString("yyyy-MM-ddTHH:mm:ss"), end = s.End.ToString("yyyy-MM-ddTHH:mm:ss"), appointmentType = type,
    };

    public static object AppointmentItem(AppointmentDto a) => new
    {
        appointmentId = a.Id, status = a.Status, providerName = a.ProviderName, clinicName = a.ClinicName,
        start = a.Start.ToString("yyyy-MM-ddTHH:mm:ss"), appointmentType = a.AppointmentType, reason = a.Reason,
    };

    public static readonly IReadOnlySet<WorkflowState> CommitStates = new HashSet<WorkflowState> { WorkflowState.AwaitingConfirmation };

    public static bool TryParseDate(string? value, out DateOnly date) =>
        DateOnly.TryParseExact(value?.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out date);
}

// ------------------------------------------------------------------ directory

public sealed class GetClinicsTool(IClinicApiClient api) : AgentToolBase<NoArguments>
{
    public override string Name => "get_clinics";
    public override string Description => "Lists the clinic locations (id, name, address).";
    public override string AgentType => ClinicKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Read;

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, NoArguments args, CancellationToken ct)
    {
        var clinics = await api.GetClinicsAsync(ct);
        var items = clinics.Select(c => new { id = c.Id, name = c.Name, address = c.Address }).ToList();
        return ToolResult.Ok(new { clinics = items }, new UiBlock(UiBlockTypes.Clinics, "Our clinics", new { items }));
    }
}

public sealed class GetSpecialtiesTool(IClinicApiClient api) : AgentToolBase<NoArguments>
{
    public override string Name => "get_specialties";
    public override string Description => "Lists the medical specialties offered (id, name).";
    public override string AgentType => ClinicKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Read;

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, NoArguments args, CancellationToken ct) =>
        ToolResult.Ok(new { specialties = await api.GetSpecialtiesAsync(ct) });
}

public sealed class SearchProvidersArgs
{
    [Description("Specialty id or name, e.g. 'orthopedics'.")] [StringLength(60)]
    public string? Specialty { get; init; }
    [Description("Optional clinic id from get_clinics.")] [StringLength(60)]
    public string? ClinicId { get; init; }
    [Description("Optional provider name fragment.")] [StringLength(60)]
    public string? Name { get; init; }
}

public sealed class SearchProvidersTool(IClinicApiClient api) : AgentToolBase<SearchProvidersArgs>
{
    public override string Name => "search_providers";
    public override string Description => "Finds doctors/providers by specialty, clinic or name.";
    public override string AgentType => ClinicKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Read;

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, SearchProvidersArgs args, CancellationToken ct)
    {
        var providers = await api.SearchProvidersAsync(args.Specialty, args.ClinicId, args.Name, ct);
        if (context.Workflow.Intent is null) context.Workflow.SetIntent("book_appointment");
        if (!string.IsNullOrWhiteSpace(args.Specialty) && providers.Count > 0) context.Workflow.Set(ClinicKeys.Specialty, providers[0].SpecialtyId);
        var items = providers.Select(p => new { id = p.Id, name = p.Name, specialty = p.Specialty, specialtyId = p.SpecialtyId, clinicName = p.ClinicName }).ToList();
        if (items.Count == 0) return ToolResult.Ok(new { providers = items, note = "No providers match. Offer the list of specialties." });
        return ToolResult.Ok(new { providers = items }, new UiBlock(UiBlockTypes.Providers, "Available providers", new { items }));
    }
}

public sealed class AppointmentTypesArgs
{
    [Description("Optional specialty id to filter appointment types.")] [StringLength(60)]
    public string? SpecialtyId { get; init; }
}

public sealed class GetAppointmentTypesTool(IClinicApiClient api) : AgentToolBase<AppointmentTypesArgs>
{
    public override string Name => "get_appointment_types";
    public override string Description => "Lists appointment types (id, name, duration), optionally for a specialty.";
    public override string AgentType => ClinicKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Read;

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, AppointmentTypesArgs args, CancellationToken ct) =>
        ToolResult.Ok(new { appointmentTypes = (await api.GetAppointmentTypesAsync(args.SpecialtyId ?? context.Workflow.Get(ClinicKeys.Specialty), ct))
            .Select(t => new { id = t.Id, name = t.Name, durationMinutes = t.DurationMinutes, newPatientsOnly = t.NewPatientsOnly }) });
}

// ------------------------------------------------------------------ identity

public sealed class VerifyPatientArgs
{
    [Required, StringLength(80, MinimumLength = 1)] [Description("Patient's last name.")]
    public string LastName { get; init; } = string.Empty;
    [Required, RegularExpression(@"^\d{4}-\d{2}-\d{2}$")] [Description("Date of birth, yyyy-MM-dd.")]
    public string DateOfBirth { get; init; } = string.Empty;
    [Required, RegularExpression(@"^\d{4}$")] [Description("Last 4 digits of the phone number on file.")]
    public string PhoneLast4 { get; init; } = string.Empty;
}

public sealed class VerifyPatientTool(IClinicApiClient api) : AgentToolBase<VerifyPatientArgs>
{
    private const int MaxAttempts = 3;

    public override string Name => "verify_patient";
    public override string Description =>
        "Verifies an EXISTING patient using last name, date of birth and the last 4 digits of their phone number. Required before booking, viewing, rescheduling or cancelling.";
    public override string AgentType => ClinicKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Sensitive;

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, VerifyPatientArgs args, CancellationToken ct)
    {
        var attempts = int.TryParse(context.Workflow.Get(ClinicKeys.VerificationAttempts), out var a) ? a : 0;
        if (attempts >= MaxAttempts)
            return ToolResult.Fail("verification_locked", "Too many failed verification attempts. Offer to connect the patient with a receptionist (request_human_handover).");
        if (!ClinicKeys.TryParseDate(args.DateOfBirth, out var dob))
            return ToolResult.Fail("invalid_arguments", "Date of birth must be yyyy-MM-dd.");

        var patient = await api.VerifyPatientAsync(args.LastName, dob, args.PhoneLast4, ct);
        if (patient is null)
        {
            context.Workflow.Set(ClinicKeys.VerificationAttempts, (attempts + 1).ToString(CultureInfo.InvariantCulture));
            return ToolResult.Fail("verification_failed",
                $"Details did not match our records ({MaxAttempts - attempts - 1} attempts left). Ask the patient to re-check; do not reveal which detail was wrong.");
        }

        context.Workflow.Set(ClinicKeys.VerificationAttempts, null);
        context.Workflow.Set(ClinicKeys.PatientId, patient.Id);
        context.Workflow.Set(ClinicKeys.PatientFirstName, patient.FirstName);
        context.Workflow.MarkIdentityVerified(patient.Id, "patient");
        return ToolResult.Ok(new { verified = true, firstName = patient.FirstName });
    }
}

public sealed class RegisterPatientArgs
{
    [Required, StringLength(60, MinimumLength = 1)] public string FirstName { get; init; } = string.Empty;
    [Required, StringLength(80, MinimumLength = 1)] public string LastName { get; init; } = string.Empty;
    [Required, RegularExpression(@"^\d{4}-\d{2}-\d{2}$")] [Description("Date of birth, yyyy-MM-dd.")]
    public string DateOfBirth { get; init; } = string.Empty;
    [Required, RegularExpression(@"^[+0-9 ()-]{7,20}$")] [Description("Contact phone number.")]
    public string Phone { get; init; } = string.Empty;
    [EmailAddress, StringLength(120)] [Description("Optional email for confirmations.")]
    public string? Email { get; init; }
}

public sealed class RegisterPatientTool(IClinicApiClient api, IOptions<ClinicOptions> options, TimeProvider time) : AgentToolBase<RegisterPatientArgs>
{
    public override string Name => "register_patient";
    public override string Description =>
        "Registers a NEW patient (first name, last name, date of birth, phone, optional email). Only for people who are not yet patients; collect only these fields.";
    public override string AgentType => ClinicKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Sensitive;

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, RegisterPatientArgs args, CancellationToken ct)
    {
        if (!options.Value.AllowRegistration)
            return ToolResult.Fail("registration_disabled", "Online registration is not available. Offer a handover to reception.");
        if (context.Workflow.IsIdentityVerified)
            return ToolResult.Fail("already_verified", "The patient is already verified in this conversation.");
        if (!ClinicKeys.TryParseDate(args.DateOfBirth, out var dob) || dob > DateOnly.FromDateTime(time.GetUtcNow().UtcDateTime) || dob.Year < 1900)
            return ToolResult.Fail("invalid_arguments", "Date of birth is not valid.");

        var patient = await api.RegisterPatientAsync(new RegisterPatientRequest(args.FirstName, args.LastName, dob, args.Phone, args.Email), ct);
        context.Workflow.Set(ClinicKeys.PatientId, patient.Id);
        context.Workflow.Set(ClinicKeys.PatientFirstName, patient.FirstName);
        context.Workflow.MarkIdentityVerified(patient.Id, "patient");
        return ToolResult.Ok(new { registered = true, verified = true, firstName = patient.FirstName, note = "New patient: use appointment type 'new-consult'." });
    }
}

// ------------------------------------------------------------------ availability

public sealed class GetSlotsArgs
{
    [Description("Specialty id, e.g. 'orthopedics'. Required if providerId is not given.")] [StringLength(60)]
    public string? Specialty { get; init; }
    [Description("Optional provider id from search_providers.")] [StringLength(60)]
    public string? ProviderId { get; init; }
    [Description("Optional clinic id.")] [StringLength(60)]
    public string? ClinicId { get; init; }
    [Required, RegularExpression(@"^\d{4}-\d{2}-\d{2}$")] [Description("First date to search, yyyy-MM-dd.")]
    public string Date { get; init; } = string.Empty;
    [RegularExpression(@"^\d{4}-\d{2}-\d{2}$")] [Description("Optional last date to search (max 14 days after date).")]
    public string? ToDate { get; init; }
    [RegularExpression(@"^\d{2}:\d{2}$")] [Description("Optional preferred time HH:mm (24h); closest slots are returned first.")]
    public string? PreferredTime { get; init; }
}

public sealed class GetAvailableSlotsTool(IClinicApiClient api, IOptions<ClinicOptions> options) : AgentToolBase<GetSlotsArgs>
{
    public override string Name => "get_available_slots";
    public override string Description => "Returns REAL-TIME available appointment slots from the clinic system. Never state availability without calling this.";
    public override string AgentType => ClinicKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Read;

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, GetSlotsArgs args, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(args.Specialty) && string.IsNullOrWhiteSpace(args.ProviderId))
            return ToolResult.Fail("invalid_arguments", "Provide a specialty or a providerId.");
        if (!ClinicKeys.TryParseDate(args.Date, out var from)) return ToolResult.Fail("invalid_arguments", "Invalid date.");
        var to = ClinicKeys.TryParseDate(args.ToDate, out var t) && t >= from ? t : from;
        if (to > from.AddDays(14)) to = from.AddDays(14);

        string? specialtyId = null;
        if (!string.IsNullOrWhiteSpace(args.Specialty))
        {
            var match = (await api.SearchProvidersAsync(args.Specialty, null, null, ct)).FirstOrDefault();
            if (match is null) return ToolResult.Fail("unknown_specialty", "Specialty not found. Call get_specialties.");
            specialtyId = match.SpecialtyId;
            context.Workflow.Set(ClinicKeys.Specialty, specialtyId);
        }

        var slots = await api.GetAvailableSlotsAsync(specialtyId, args.ProviderId, args.ClinicId, from, to, ct);
        IEnumerable<SlotDto> ordered = slots;
        if (TimeOnly.TryParse(args.PreferredTime, CultureInfo.InvariantCulture, out var preferred))
            ordered = slots.OrderBy(s => s.Start.Date).ThenBy(s => Math.Abs((TimeOnly.FromDateTime(s.Start).ToTimeSpan() - preferred.ToTimeSpan()).TotalMinutes));
        var top = ordered.Take(options.Value.MaxSlotsReturned).OrderBy(s => s.Start).ToList();

        if (context.Workflow.Intent is null) context.Workflow.SetIntent("book_appointment");
        if (top.Count == 0)
            return ToolResult.Ok(new { slots = Array.Empty<object>(), note = "No availability in that range. Offer other dates or providers." });

        context.Workflow.Advance(WorkflowState.AvailabilityValidated);
        var items = top.Select(s => ClinicKeys.SlotItem(s)).ToList();
        return ToolResult.Ok(new { slots = items, totalAvailable = slots.Count },
            new UiBlock(UiBlockTypes.Slots, "Available appointments", new { items }));
    }
}

// ------------------------------------------------------------------ booking

public sealed class PrepareBookingArgs
{
    [Required, StringLength(80)] [Description("slotId from get_available_slots.")]
    public string SlotId { get; init; } = string.Empty;
    [Required, StringLength(60)] [Description("Appointment type id from get_appointment_types.")]
    public string AppointmentTypeId { get; init; } = string.Empty;
    [Required, StringLength(200, MinimumLength = 2)] [Description("Brief non-clinical reason for the visit in the patient's words (e.g. 'knee pain'). Do not ask for medical history.")]
    public string Reason { get; init; } = string.Empty;
}

internal sealed record BookingPayload(string PatientId, string SlotId, string AppointmentTypeId, string Reason);

public sealed class PrepareAppointmentBookingTool(IClinicApiClient api, IConfirmationService confirmations) : AgentToolBase<PrepareBookingArgs>
{
    public override string Name => "prepare_appointment_booking";
    public override string Description =>
        "Validates the chosen slot and prepares a booking summary for the patient to confirm. Does NOT book. Requires a verified patient.";
    public override string AgentType => ClinicKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Prepare;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, PrepareBookingArgs args, CancellationToken ct)
    {
        var slot = await api.GetSlotAsync(args.SlotId, ct);
        if (slot is null) return ToolResult.Fail("slot_not_found", "That slot id is not valid. Use a slotId from get_available_slots.");
        if (!slot.Available) return ToolResult.Fail("slot_unavailable", "That slot is no longer available. Offer other slots.");
        var type = (await api.GetAppointmentTypesAsync(null, ct)).FirstOrDefault(t => t.Id == args.AppointmentTypeId);
        if (type is null) return ToolResult.Fail("invalid_appointment_type", "Unknown appointment type. Call get_appointment_types.");

        var patientId = context.Workflow.VerifiedSubjectId!; // never from LLM arguments
        context.Workflow.SetIntent("book_appointment");
        context.Workflow.Set(ClinicKeys.ProviderId, slot.ProviderId);
        context.Workflow.Set(ClinicKeys.SlotId, slot.SlotId);
        context.Workflow.Set(ClinicKeys.AppointmentTypeId, type.Id);
        context.Workflow.Set(ClinicKeys.Reason, args.Reason.Trim());
        context.Workflow.Advance(WorkflowState.InformationCollected);

        var details = new Dictionary<string, string>
        {
            ["Patient"] = context.Workflow.Get(ClinicKeys.PatientFirstName) ?? "Verified patient",
            ["Provider"] = slot.ProviderName,
            ["Clinic"] = slot.ClinicName,
            ["Date & time"] = ClinicKeys.Display(slot.Start),
            ["Appointment type"] = type.Name,
            ["Reason"] = args.Reason.Trim(),
        };
        var summary = $"{type.Name} with {slot.ProviderName} at {slot.ClinicName} on {ClinicKeys.Display(slot.Start)}";
        var (record, block) = await confirmations.CreateAsync(context, new ConfirmationRequest(
            "appointment", "confirm_appointment_booking", new BookingPayload(patientId, slot.SlotId, type.Id, args.Reason.Trim()), summary, details), ct);

        return ToolResult.Ok(new { awaitingConfirmation = true, confirmationId = record.Id, summary,
            note = "A summary card is shown. Ask the patient to confirm (Confirm button or 'yes'). Do not say it is booked." }, block);
    }
}

public sealed class ConfirmAppointmentBookingTool(IClinicApiClient api, IConfirmationService confirmations, ITransactionService transactions,
    INotificationService notifications) : AgentToolBase<NoArguments>
{
    public override string Name => "confirm_appointment_booking";
    public override string Description => "Executes a booking the patient has explicitly confirmed. Only the platform can run this after confirmation.";
    public override string AgentType => ClinicKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Commit;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true, AllowedStates = ClinicKeys.CommitStates, Timeout = TimeSpan.FromSeconds(40) };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, NoArguments args, CancellationToken ct)
    {
        var confirmation = context.AcceptedConfirmation!;
        var payload = confirmations.ReadPayload<BookingPayload>(confirmation);
        if (payload.PatientId != context.Workflow.VerifiedSubjectId)
            return ToolResult.Fail("identity_mismatch", "The verified patient does not match this booking.");

        // Revalidate availability right before executing; the clinic system enforces it atomically as well.
        var slot = await api.GetSlotAsync(payload.SlotId, ct);
        if (slot is null || !slot.Available)
        {
            await confirmations.MarkExecutedAsync(confirmation, ct);
            context.Workflow.SetPendingConfirmation(null);
            context.Workflow.TransitionTo(WorkflowState.RequiresClarification);
            return new ToolResult
            {
                Success = false, ErrorCode = "slot_unavailable", ErrorMessage = "Slot no longer available.",
                Data = new { error = "slot_unavailable" },
                UserMessage = "I'm sorry — that time was just taken by someone else, so nothing was booked. Would you like me to find the next available times?",
            };
        }

        var result = await transactions.ExecuteAsync(context, new TransactionRequest(TransactionKind.Appointment, confirmation),
            async (key, token) =>
            {
                var appointment = await api.BookAppointmentAsync(new BookAppointmentRequest(payload.PatientId, payload.SlotId, payload.AppointmentTypeId, payload.Reason), key, token);
                return (appointment.Id, JsonSerializer.Serialize(ClinicKeys.AppointmentItem(appointment)), TransactionStatus.Completed);
            }, ct);

        return await ClinicTransactionResults.BuildAsync(context, result, "appointment", "booked", notifications, api, ct);
    }
}

internal static class ClinicTransactionResults
{
    public static async Task<ToolResult> BuildAsync(ToolContext context, TransactionExecutionResult result, string kind, string verb,
        INotificationService notifications, IClinicApiClient api, CancellationToken ct)
    {
        var demo = context.IsDemo ? " (DEMO – synthetic booking, no real appointment exists)" : string.Empty;
        switch (result.Status)
        {
            case TransactionStatus.Completed:
                var appointment = await api.GetAppointmentAsync(result.ExternalReference!, ct);
                if (context.Agent.NotifyOnTransaction && appointment is not null)
                    await notifications.SendAsync(new NotificationMessage(context.TenantId, context.Agent.Key, appointment.PatientId,
                        $"appointment-{verb}", new Dictionary<string, string> { ["appointmentId"] = appointment.Id }), ct);
                context.Workflow.Set(ClinicKeys.AppointmentId, result.ExternalReference);
                var details = new Dictionary<string, string>();
                if (appointment is not null)
                {
                    details["Provider"] = appointment.ProviderName;
                    details["Clinic"] = appointment.ClinicName;
                    details["Date & time"] = ClinicKeys.Display(appointment.Start);
                    details["Type"] = appointment.AppointmentType;
                    details["Status"] = appointment.Status;
                }
                var when = appointment is null ? string.Empty : $" for {ClinicKeys.Display(appointment.Start)} with {appointment.ProviderName}";
                var message = result.WasDuplicate
                    ? $"This was already {verb}. Your reference is {result.ExternalReference}{demo}."
                    : $"Your {kind} is {verb}{when}. Reference: {result.ExternalReference}{demo}. Is there anything else I can help with?";
                return new ToolResult
                {
                    Success = true,
                    Data = new { status = "completed", reference = result.ExternalReference, isDemo = context.IsDemo },
                    UserMessage = message,
                    Blocks = [new UiBlock(UiBlockTypes.Transaction, $"Appointment {verb}", new { reference = result.ExternalReference, kind, status = "Completed", isDemo = context.IsDemo, details })],
                };
            case TransactionStatus.Unknown:
                return new ToolResult
                {
                    Success = false, ErrorCode = "transaction_status_unknown", ErrorMessage = result.ErrorMessage,
                    Data = new { status = "unknown" },
                    UserMessage = "The clinic system didn't respond in time, so I'm verifying whether the request went through. Please don't book again — I'll update you here, or our team will follow up.",
                };
            default:
                return new ToolResult
                {
                    Success = false, ErrorCode = "transaction_failed", ErrorMessage = result.ErrorMessage,
                    Data = new { status = "failed", error = result.ErrorMessage },
                    UserMessage = $"I'm sorry — the {kind} could not be completed: {result.ErrorMessage} Nothing was changed. Would you like to try a different time?",
                };
        }
    }
}

// ------------------------------------------------------------------ existing appointments

public sealed class GetMyAppointmentsTool(IClinicApiClient api) : AgentToolBase<NoArguments>
{
    public override string Name => "get_my_appointments";
    public override string Description => "Lists the verified patient's appointments (upcoming and past).";
    public override string AgentType => ClinicKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Read;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, NoArguments args, CancellationToken ct)
    {
        var list = await api.GetPatientAppointmentsAsync(context.Workflow.VerifiedSubjectId!, ct);
        return ToolResult.Ok(new { appointments = list.Select(ClinicKeys.AppointmentItem) });
    }
}

public sealed class AppointmentIdArgs
{
    [Required, StringLength(40)] [Description("Appointment reference, e.g. APT-1A2B3C4D.")]
    public string AppointmentId { get; init; } = string.Empty;
}

public sealed class GetAppointmentDetailsTool(IClinicApiClient api) : AgentToolBase<AppointmentIdArgs>
{
    public override string Name => "get_appointment_details";
    public override string Description => "Returns status and details of one of the verified patient's appointments.";
    public override string AgentType => ClinicKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Read;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, AppointmentIdArgs args, CancellationToken ct)
    {
        var appointment = await ClinicOwnership.LoadOwnedAsync(api, context, args.AppointmentId, ct);
        if (appointment is null) return ToolResult.Fail("appointment_not_found", "No appointment with that reference was found for this patient.");
        return ToolResult.Ok(ClinicKeys.AppointmentItem(appointment),
            new UiBlock(UiBlockTypes.Appointment, "Appointment details", ClinicKeys.AppointmentItem(appointment)));
    }
}

internal static class ClinicOwnership
{
    /// <summary>Returns the appointment only if it belongs to the verified patient (prevents IDOR).</summary>
    public static async Task<AppointmentDto?> LoadOwnedAsync(IClinicApiClient api, ToolContext context, string appointmentId, CancellationToken ct)
    {
        var appointment = await api.GetAppointmentAsync(appointmentId.Trim().ToUpperInvariant(), ct);
        return appointment is not null && appointment.PatientId == context.Workflow.VerifiedSubjectId ? appointment : null;
    }
}

public sealed class RescheduleArgs
{
    [Required, StringLength(40)] [Description("Existing appointment reference.")]
    public string AppointmentId { get; init; } = string.Empty;
    [Required, StringLength(80)] [Description("New slotId from get_available_slots.")]
    public string NewSlotId { get; init; } = string.Empty;
}

internal sealed record ReschedulePayload(string PatientId, string AppointmentId, string NewSlotId);

public sealed class RescheduleAppointmentTool(IClinicApiClient api, IConfirmationService confirmations) : AgentToolBase<RescheduleArgs>
{
    public override string Name => "reschedule_appointment";
    public override string Description => "Prepares moving an existing appointment to a new available slot and shows a summary to confirm. Does NOT change anything yet.";
    public override string AgentType => ClinicKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Prepare;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, RescheduleArgs args, CancellationToken ct)
    {
        var appointment = await ClinicOwnership.LoadOwnedAsync(api, context, args.AppointmentId, ct);
        if (appointment is null) return ToolResult.Fail("appointment_not_found", "No appointment with that reference was found for this patient.");
        if (appointment.Status != "booked") return ToolResult.Fail("appointment_not_active", $"The appointment is {appointment.Status}.");
        var slot = await api.GetSlotAsync(args.NewSlotId, ct);
        if (slot is null || !slot.Available) return ToolResult.Fail("slot_unavailable", "The new slot is not available. Offer other slots.");

        context.Workflow.SetIntent("reschedule_appointment");
        context.Workflow.Set(ClinicKeys.AppointmentId, appointment.Id);
        context.Workflow.Set(ClinicKeys.SlotId, slot.SlotId);
        var details = new Dictionary<string, string>
        {
            ["Appointment"] = appointment.Id,
            ["Current time"] = $"{ClinicKeys.Display(appointment.Start)} with {appointment.ProviderName}",
            ["New time"] = $"{ClinicKeys.Display(slot.Start)} with {slot.ProviderName}",
            ["Clinic"] = slot.ClinicName,
        };
        var summary = $"Move {appointment.Id} to {ClinicKeys.Display(slot.Start)} with {slot.ProviderName}";
        var (record, block) = await confirmations.CreateAsync(context, new ConfirmationRequest("reschedule", "confirm_appointment_reschedule",
            new ReschedulePayload(context.Workflow.VerifiedSubjectId!, appointment.Id, slot.SlotId), summary, details), ct);
        return ToolResult.Ok(new { awaitingConfirmation = true, confirmationId = record.Id, summary }, block);
    }
}

public sealed class ConfirmAppointmentRescheduleTool(IClinicApiClient api, IConfirmationService confirmations, ITransactionService transactions,
    INotificationService notifications) : AgentToolBase<NoArguments>
{
    public override string Name => "confirm_appointment_reschedule";
    public override string Description => "Executes a reschedule the patient explicitly confirmed. Platform-executed only.";
    public override string AgentType => ClinicKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Commit;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true, AllowedStates = ClinicKeys.CommitStates, Timeout = TimeSpan.FromSeconds(40) };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, NoArguments args, CancellationToken ct)
    {
        var confirmation = context.AcceptedConfirmation!;
        var payload = confirmations.ReadPayload<ReschedulePayload>(confirmation);
        if (payload.PatientId != context.Workflow.VerifiedSubjectId) return ToolResult.Fail("identity_mismatch", "Verified patient mismatch.");

        var result = await transactions.ExecuteAsync(context, new TransactionRequest(TransactionKind.AppointmentReschedule, confirmation),
            async (key, token) =>
            {
                var updated = await api.RescheduleAppointmentAsync(payload.AppointmentId, payload.NewSlotId, key, token);
                return (updated.Id, JsonSerializer.Serialize(ClinicKeys.AppointmentItem(updated)), TransactionStatus.Completed);
            }, ct);
        return await ClinicTransactionResults.BuildAsync(context, result, "appointment", "rescheduled", notifications, api, ct);
    }
}

public sealed class CancelArgs
{
    [Required, StringLength(40)] [Description("Appointment reference to cancel.")]
    public string AppointmentId { get; init; } = string.Empty;
    [StringLength(200)] [Description("Optional cancellation reason.")]
    public string? Reason { get; init; }
}

internal sealed record CancelPayload(string PatientId, string AppointmentId, string Reason);

public sealed class CancelAppointmentTool(IClinicApiClient api, IConfirmationService confirmations) : AgentToolBase<CancelArgs>
{
    public override string Name => "cancel_appointment";
    public override string Description => "Prepares cancellation of the patient's appointment and shows a summary to confirm. Does NOT cancel yet.";
    public override string AgentType => ClinicKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Prepare;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, CancelArgs args, CancellationToken ct)
    {
        var appointment = await ClinicOwnership.LoadOwnedAsync(api, context, args.AppointmentId, ct);
        if (appointment is null) return ToolResult.Fail("appointment_not_found", "No appointment with that reference was found for this patient.");
        if (appointment.Status != "booked") return ToolResult.Fail("appointment_not_active", $"The appointment is already {appointment.Status}.");

        context.Workflow.SetIntent("cancel_appointment");
        context.Workflow.Set(ClinicKeys.AppointmentId, appointment.Id);
        var details = new Dictionary<string, string>
        {
            ["Appointment"] = appointment.Id,
            ["Date & time"] = ClinicKeys.Display(appointment.Start),
            ["Provider"] = appointment.ProviderName,
            ["Clinic"] = appointment.ClinicName,
        };
        var summary = $"Cancel {appointment.Id} on {ClinicKeys.Display(appointment.Start)} with {appointment.ProviderName}";
        var (record, block) = await confirmations.CreateAsync(context, new ConfirmationRequest("cancellation", "confirm_appointment_cancellation",
            new CancelPayload(context.Workflow.VerifiedSubjectId!, appointment.Id, args.Reason ?? "Cancelled by patient"), summary, details), ct);
        return ToolResult.Ok(new { awaitingConfirmation = true, confirmationId = record.Id, summary }, block);
    }
}

public sealed class ConfirmAppointmentCancellationTool(IClinicApiClient api, IConfirmationService confirmations, ITransactionService transactions,
    INotificationService notifications) : AgentToolBase<NoArguments>
{
    public override string Name => "confirm_appointment_cancellation";
    public override string Description => "Executes a cancellation the patient explicitly confirmed. Platform-executed only.";
    public override string AgentType => ClinicKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Commit;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true, AllowedStates = ClinicKeys.CommitStates, Timeout = TimeSpan.FromSeconds(40) };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, NoArguments args, CancellationToken ct)
    {
        var confirmation = context.AcceptedConfirmation!;
        var payload = confirmations.ReadPayload<CancelPayload>(confirmation);
        if (payload.PatientId != context.Workflow.VerifiedSubjectId) return ToolResult.Fail("identity_mismatch", "Verified patient mismatch.");

        var result = await transactions.ExecuteAsync(context, new TransactionRequest(TransactionKind.AppointmentCancellation, confirmation),
            async (key, token) =>
            {
                var cancelled = await api.CancelAppointmentAsync(payload.AppointmentId, payload.Reason, key, token);
                return (cancelled.Id, JsonSerializer.Serialize(ClinicKeys.AppointmentItem(cancelled)), TransactionStatus.Completed);
            }, ct);
        return await ClinicTransactionResults.BuildAsync(context, result, "appointment", "cancelled", notifications, api, ct);
    }
}
