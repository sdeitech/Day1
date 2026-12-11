using System.Globalization;
using System.Text.Json;
using BookingAgent.Core.Services;

namespace BookingAgent.Core.Agent.Tools;

public sealed class SearchDoctorsTool(IAppointmentService appointments) : IReadTool
{
    public string Capability => "healthcare";
    public string Label => "Searching doctors";

    public AiToolDefinition Definition { get; } = new(
        "search_doctors",
        "Find doctors, optionally filtered by specialty (e.g. 'cardiology') and/or name. The name filter also matches clinic and area names (e.g. 'Hingaghat'). Returns doctor ids, clinics and fees.",
        ToolJson.Schema(new
        {
            specialty = new { type = "string" },
            name = new { type = "string" },
        }));

    public async Task<ToolOutcome> ExecuteAsync(ToolContext context, JsonElement input, CancellationToken ct)
    {
        var args = new ToolInput(input);
        var doctors = await appointments.SearchDoctorsAsync(args.OptionalString("specialty"), args.OptionalString("name"), ct);
        return ToolJson.Ok(
            new { doctors = doctors.Select(d => new { doctor_id = d.Id, d.Name, d.Specialty, d.Clinic, d.Fee }) },
            $"Found {doctors.Count} doctor(s).");
    }
}

public sealed class ListAvailableSlotsTool(IAppointmentService appointments) : IReadTool
{
    public string Capability => "healthcare";
    public string Label => "Checking availability";

    public AiToolDefinition Definition { get; } = new(
        "list_available_slots",
        "List the open appointment times for one doctor on one date. Always call this before booking; only offer times returned here.",
        ToolJson.Schema(new
        {
            doctor_id = new { type = "integer" },
            date = new { type = "string", description = "YYYY-MM-DD" },
        }, "doctor_id", "date"));

    public async Task<ToolOutcome> ExecuteAsync(ToolContext context, JsonElement input, CancellationToken ct)
    {
        var args = new ToolInput(input);
        var (doctor, slots) = await appointments.GetAvailableSlotsAsync(args.RequireInt("doctor_id"), args.RequireDate("date"), ct);
        return ToolJson.Ok(
            new { doctor = doctor.Name, slots = slots.Select(s => s.ToString("yyyy-MM-dd'T'HH:mm", CultureInfo.InvariantCulture)) },
            $"{slots.Count} free slot(s).");
    }
}

public sealed class ListMyAppointmentsTool(IAppointmentService appointments) : IReadTool
{
    public string Capability => "healthcare";
    public string Label => "Checking your appointments";

    public AiToolDefinition Definition { get; } = new(
        "list_my_appointments",
        "List the current user's appointments. Use it to verify a booking.",
        ToolJson.Schema(new { }));

    public async Task<ToolOutcome> ExecuteAsync(ToolContext context, JsonElement input, CancellationToken ct)
    {
        var items = await appointments.ListAsync(context.UserId, ct);
        return ToolJson.Ok(
            new
            {
                appointments = items.Select(a => new
                {
                    booking_reference = a.BookingReference,
                    doctor = a.Doctor?.Name,
                    clinic = a.Doctor?.Clinic,
                    start_time = a.StartTime.ToString("yyyy-MM-dd'T'HH:mm", CultureInfo.InvariantCulture),
                    status = a.Status.ToString(),
                }),
            },
            $"{items.Count} appointment(s).");
    }
}

public sealed class BookAppointmentTool(IAppointmentService appointments) : ICommitTool
{
    public string Capability => "healthcare";
    public string Label => "Preparing your booking";

    public AiToolDefinition Definition { get; } = new(
        "book_appointment",
        "Request a booking for one specific time with one doctor. This does NOT book immediately: the user is shown a summary " +
        "and must approve it. Call it only after the user has chosen a doctor and a time returned by list_available_slots.",
        ToolJson.Schema(new
        {
            doctor_id = new { type = "integer" },
            start_time = new { type = "string", description = "Local time, YYYY-MM-DDTHH:mm, exactly as returned by list_available_slots" },
            reason = new { type = "string", description = "Short reason for the visit" },
        }, "doctor_id", "start_time", "reason"));

    public async Task<ConfirmationPrompt> PrepareAsync(ToolContext context, JsonElement input, CancellationToken ct)
    {
        var args = new ToolInput(input);
        var doctorId = args.RequireInt("doctor_id");
        var start = args.RequireDateTime("start_time");
        var reason = args.RequireString("reason", 200);

        var doctor = await appointments.EnsureSlotBookableAsync(context.UserId, doctorId, start, ct);

        return new ConfirmationPrompt(
            "Confirm appointment",
            [
                new("Doctor", $"{doctor.Name} ({doctor.Specialty})"),
                new("Clinic", doctor.Clinic),
                new("When", start.ToString("dddd d MMMM yyyy 'at' HH:mm", CultureInfo.InvariantCulture)),
                new("Reason", reason),
                new("Fee", doctor.Fee.ToString("0.00", CultureInfo.InvariantCulture)),
            ],
            Fingerprint: $"{doctorId}|{start:O}|{doctor.Fee.ToString(CultureInfo.InvariantCulture)}");
    }

    public async Task<ToolOutcome> ExecuteApprovedAsync(ToolContext context, JsonElement input, string approvedFingerprint, CancellationToken ct)
    {
        // Re-validate against current data: availability or fee may have changed since the user approved.
        var current = await PrepareAsync(context, input, ct);
        if (current.Fingerprint != approvedFingerprint)
            return ToolJson.Error("The appointment details changed since you approved them. Nothing was booked.");

        var args = new ToolInput(input);
        var appointment = await appointments.BookAsync(
            context.UserId, args.RequireInt("doctor_id"), args.RequireDateTime("start_time"), args.RequireString("reason", 200), ct);

        var when = appointment.StartTime.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture);
        return ToolJson.Ok(
            new { status = "CONFIRMED", booking_reference = appointment.BookingReference, start_time = when },
            $"Appointment confirmed for {when}. Reference {appointment.BookingReference}.");
    }
}
