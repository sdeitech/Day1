using System.Globalization;
using System.Text.Json;

namespace AppointmentAgent;

/// <summary>A provider-neutral tool definition. Each AI provider converts it to its own format.</summary>
public sealed record ToolSpec(
    string Name,
    string Description,
    Dictionary<string, string> Properties,   // parameter name -> description (all parameters are strings)
    string[] Required);

/// <summary>
/// The tools the AI can call, and the code that runs them against BookingService.
/// <paramref name="confirm"/> asks the client to approve a booking, reschedule or cancellation
/// before it is saved, so this doesn't depend on the AI remembering to ask. Null = auto-approve (tests).
/// </summary>
public sealed class BookingTools(BookingService booking, Func<string, bool>? confirm = null)
{
    private const string NotConfirmed =
        "The client did not confirm, so nothing was changed. Ask what they would like to change.";

    private static readonly string[] DateTimeFormats =
        ["yyyy-MM-ddTHH:mm", "yyyy-MM-dd HH:mm", "yyyy-MM-ddTHH:mm:ss", "yyyy-MM-dd HH:mm:ss"];

    // ---------- Definitions sent to the AI ----------

    public static readonly IReadOnlyList<ToolSpec> Specs =
    [
        new("check_availability",
            "List free start times on one date. Always call this before suggesting or booking a time; never guess availability.",
            new()
            {
                ["date"] = "Date as YYYY-MM-DD.",
                ["service"] = "Service name, used for the appointment length. Optional.",
            },
            ["date"]),
        new("book_appointment",
            "Book an appointment once you have every required detail. The app shows the details to the client and asks them to confirm before saving.",
            new()
            {
                ["client_name"] = "Client's full name.",
                ["client_email"] = "Client's email. Give this or client_phone.",
                ["client_phone"] = "Client's phone. Give this or client_email.",
                ["service"] = "One of the offered service names.",
                ["start"] = "Local start time as YYYY-MM-DDTHH:mm (24h).",
                ["notes"] = "Anything the client wants noted. Optional.",
            },
            ["client_name", "service", "start"]),
        new("find_appointments",
            "Look up existing appointments by booking id, client name, email or phone, and/or date.",
            new()
            {
                ["query"] = "Booking id (APT-123456), name, email or phone. Optional.",
                ["date"] = "Date as YYYY-MM-DD. Optional.",
            },
            []),
        new("reschedule_appointment",
            "Move an existing appointment to a new start time. The app asks the client to confirm before saving.",
            new()
            {
                ["appointment_id"] = "Booking id, e.g. APT-123456.",
                ["new_start"] = "New local start time as YYYY-MM-DDTHH:mm (24h).",
            },
            ["appointment_id", "new_start"]),
        new("cancel_appointment",
            "Cancel an existing appointment. The app asks the client to confirm before saving.",
            new() { ["appointment_id"] = "Booking id, e.g. APT-123456." },
            ["appointment_id"]),
    ];

    // ---------- Execution ----------

    /// <summary>Runs one tool call. Returns JSON text and whether it is an error result.</summary>
    public (string Content, bool IsError) Execute(string name, IReadOnlyDictionary<string, JsonElement> input)
    {
        try
        {
            return name switch
            {
                "check_availability" => CheckAvailability(input),
                "book_appointment" => Book(input),
                "find_appointments" => FindAppointments(input),
                "reschedule_appointment" => Reschedule(input),
                "cancel_appointment" => Cancel(input),
                _ => Error($"Unknown tool {name}."),
            };
        }
        catch (ArgumentException ex)
        {
            return Error(ex.Message);
        }
    }

    private (string, bool) CheckAvailability(IReadOnlyDictionary<string, JsonElement> input)
    {
        var date = ParseDate(Required(input, "date"));
        var serviceName = Optional(input, "service");
        int duration = booking.Config.Services.FirstOrDefault(s =>
                           s.Name.Equals(serviceName, StringComparison.OrdinalIgnoreCase))?.DurationMinutes
                       ?? booking.Config.Services.FirstOrDefault()?.DurationMinutes
                       ?? booking.Config.SlotMinutes;

        var (slots, reason) = booking.GetAvailableSlots(date, duration);
        return Ok(new
        {
            date = date.ToString("yyyy-MM-dd"),
            weekday = date.DayOfWeek.ToString(),
            duration_minutes = duration,
            free_start_times = slots.Select(s => s.ToString("HH:mm")).ToList(),
            note = reason,
        });
    }

    private (string, bool) Book(IReadOnlyDictionary<string, JsonElement> input)
    {
        var name = Required(input, "client_name");
        var email = Optional(input, "client_email");
        var phone = Optional(input, "client_phone");
        var service = Required(input, "service");
        var start = ParseDateTime(Required(input, "start"));
        var notes = Optional(input, "notes");

        // Validate first so the client is never asked to confirm a booking that would fail.
        var problem = booking.CheckBooking(name, email, phone, service, start);
        if (problem is not null) return Error(problem);

        var contact = string.Join(", ", new[] { email, phone }.Where(s => s.Length > 0));
        var summary = $"Book {service} on {start:dddd dd MMM yyyy} at {start:HH:mm} for {name} ({contact})"
                      + (notes.Length > 0 ? $", notes: {notes}" : "");
        if (!Confirm(summary)) return Ok(new { booked = false, reason = NotConfirmed });

        var (appt, error) = booking.Book(name, email, phone, service, start, durationMinutes: null, notes);
        return appt is null ? Error(error!) : Ok(new { booked = true, appointment = View(appt) });
    }

    private (string, bool) FindAppointments(IReadOnlyDictionary<string, JsonElement> input)
    {
        var query = Optional(input, "query");
        var dateText = Optional(input, "date");
        if (query.Length == 0 && dateText.Length == 0) return Error("Give a query, a date, or both.");

        var found = booking.Find(query, dateText.Length > 0 ? ParseDate(dateText) : null);
        return Ok(new { count = found.Count, appointments = found.Select(View).ToList() });
    }

    private (string, bool) Reschedule(IReadOnlyDictionary<string, JsonElement> input)
    {
        var id = Required(input, "appointment_id");
        var newStart = ParseDateTime(Required(input, "new_start"));

        var problem = booking.CheckReschedule(id, newStart);
        if (problem is not null) return Error(problem);

        var current = booking.GetById(id)!;
        var summary = $"Move {current.Id} ({current.Service} for {current.ClientName}) from "
                      + $"{current.Start:ddd dd MMM HH:mm} to {newStart:dddd dd MMM yyyy} at {newStart:HH:mm}";
        if (!Confirm(summary)) return Ok(new { rescheduled = false, reason = NotConfirmed });

        var (appt, error) = booking.Reschedule(id, newStart);
        return appt is null ? Error(error!) : Ok(new { rescheduled = true, appointment = View(appt) });
    }

    private (string, bool) Cancel(IReadOnlyDictionary<string, JsonElement> input)
    {
        var id = Required(input, "appointment_id");
        var current = booking.GetById(id);
        if (current is null || !current.IsActive) return Error($"No active appointment with id {id}.");

        var summary = $"Cancel {current.Id}: {current.Service} for {current.ClientName} on "
                      + $"{current.Start:dddd dd MMM yyyy} at {current.Start:HH:mm}";
        if (!Confirm(summary)) return Ok(new { cancelled = false, reason = NotConfirmed });

        var (appt, error) = booking.Cancel(id);
        return appt is null ? Error(error!) : Ok(new { cancelled = true, appointment = View(appt) });
    }

    private bool Confirm(string summary) => confirm?.Invoke(summary) ?? true;

    // ---------- Helpers ----------

    private static object View(Appointment a) => new
    {
        id = a.Id,
        client_name = a.ClientName,
        client_email = a.ClientEmail,
        client_phone = a.ClientPhone,
        service = a.Service,
        start = a.Start.ToString("yyyy-MM-dd HH:mm"),
        end = a.End.ToString("HH:mm"),
        weekday = a.Start.DayOfWeek.ToString(),
        notes = a.Notes,
        status = a.Status,
    };

    private static (string, bool) Ok(object value) => (JsonSerializer.Serialize(value), false);
    private static (string, bool) Error(string message) => (JsonSerializer.Serialize(new { error = message }), true);

    private static string Required(IReadOnlyDictionary<string, JsonElement> input, string key)
    {
        var value = Optional(input, key);
        return value.Length > 0 ? value : throw new ArgumentException($"Missing required field \"{key}\".");
    }

    private static string Optional(IReadOnlyDictionary<string, JsonElement> input, string key) =>
        input.TryGetValue(key, out var el) && el.ValueKind == JsonValueKind.String ? el.GetString()!.Trim() : "";

    private static DateOnly ParseDate(string text) =>
        DateOnly.TryParseExact(text, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d)
            ? d
            : throw new ArgumentException($"\"{text}\" is not a date in YYYY-MM-DD format.");

    private static DateTime ParseDateTime(string text) =>
        DateTime.TryParseExact(text, DateTimeFormats, CultureInfo.InvariantCulture, DateTimeStyles.None, out var dt)
            ? dt
            : throw new ArgumentException($"\"{text}\" is not a time in YYYY-MM-DDTHH:mm format.");
}
