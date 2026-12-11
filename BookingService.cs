using System.Text.Json;

namespace AppointmentAgent;

/// <summary>
/// Stores appointments in a JSON file and writes an .ics calendar invite for each change.
/// All times are local to this computer.
/// </summary>
public sealed class BookingService
{
    private readonly BookingConfig _config;
    private readonly string _storePath;
    private readonly string _inviteDir;
    private readonly Func<DateTime> _now;
    private readonly List<Appointment> _appointments;

    /// <summary>Raised with the .ics path after each booking, cancellation or reschedule.</summary>
    public event Action<string>? InviteWritten;

    public BookingService(BookingConfig config, string dataDir, Func<DateTime>? clock = null)
    {
        _config = config;
        _now = clock ?? (() => DateTime.Now);
        Directory.CreateDirectory(dataDir);
        _storePath = Path.Combine(dataDir, "appointments.json");
        _inviteDir = Path.Combine(dataDir, "invites");
        Directory.CreateDirectory(_inviteDir);

        _appointments = File.Exists(_storePath)
            ? JsonSerializer.Deserialize<List<Appointment>>(File.ReadAllText(_storePath), BookingConfig.JsonOptions) ?? []
            : [];
    }

    public BookingConfig Config => _config;
    public DateTime Now => _now();

    // ---------- Queries ----------

    /// <summary>Free start times on a date for an appointment of the given length.</summary>
    public (List<DateTime> Slots, string? Reason) GetAvailableSlots(DateOnly date, int durationMinutes, string? excludeId = null)
    {
        if (durationMinutes <= 0) return ([], "Duration must be positive.");

        var now = _now();
        if (date < DateOnly.FromDateTime(now)) return ([], "That date is in the past.");
        if (date > DateOnly.FromDateTime(now).AddDays(_config.MaxDaysAhead))
            return ([], $"Bookings are only open up to {_config.MaxDaysAhead} days ahead.");

        var hours = _config.HoursFor(date.DayOfWeek);
        if (hours is null) return ([], $"Closed on {date.DayOfWeek}s.");

        var earliest = now.AddMinutes(_config.MinNoticeMinutes);
        var dayClose = date.ToDateTime(hours.Value.Close);
        var slots = new List<DateTime>();

        for (var start = date.ToDateTime(hours.Value.Open);
             start.AddMinutes(durationMinutes) <= dayClose;
             start = start.AddMinutes(_config.SlotMinutes))
        {
            if (start < earliest) continue;
            if (Overlaps(start, start.AddMinutes(durationMinutes), excludeId) is null) slots.Add(start);
        }

        return (slots, slots.Count == 0 ? "No free slots left that day." : null);
    }

    /// <summary>Active appointments matching a name/email/phone fragment and/or a date.</summary>
    public List<Appointment> Find(string? query, DateOnly? date, bool includeCancelled = false)
    {
        IEnumerable<Appointment> result = _appointments;
        if (!includeCancelled) result = result.Where(a => a.IsActive);
        if (date is { } d) result = result.Where(a => DateOnly.FromDateTime(a.Start) == d);
        if (!string.IsNullOrWhiteSpace(query))
        {
            var q = query.Trim();
            result = result.Where(a =>
                a.Id.Equals(q, StringComparison.OrdinalIgnoreCase) ||
                a.ClientName.Contains(q, StringComparison.OrdinalIgnoreCase) ||
                (a.ClientEmail.Length > 0 && a.ClientEmail.Contains(q, StringComparison.OrdinalIgnoreCase)) ||
                (a.ClientPhone.Length > 0 && Digits(a.ClientPhone).Contains(Digits(q)) && Digits(q).Length >= 4));
        }
        return result.OrderBy(a => a.Start).ToList();
    }

    public Appointment? GetById(string id) =>
        _appointments.FirstOrDefault(a => a.Id.Equals(id.Trim(), StringComparison.OrdinalIgnoreCase));

    // ---------- Changes ----------

    /// <summary>Returns why a booking would fail, or null if it can be made. Changes nothing.</summary>
    public string? CheckBooking(string clientName, string clientEmail, string clientPhone,
        string service, DateTime start, int? durationMinutes = null) =>
        ValidateBooking(clientName, clientEmail, clientPhone, service, start, durationMinutes, out _);

    /// <summary>Returns why a reschedule would fail, or null if it can be made. Changes nothing.</summary>
    public string? CheckReschedule(string id, DateTime newStart)
    {
        var appt = GetById(id);
        if (appt is null || !appt.IsActive) return $"No active appointment with id {id}.";
        return CheckSlot(newStart, (int)(appt.End - appt.Start).TotalMinutes, excludeId: appt.Id);
    }

    public (Appointment? Appointment, string? Error) Book(
        string clientName, string clientEmail, string clientPhone,
        string service, DateTime start, int? durationMinutes, string notes)
    {
        var error = ValidateBooking(clientName, clientEmail, clientPhone, service, start, durationMinutes, out var svc);
        if (error is not null) return (null, error);
        var duration = durationMinutes ?? svc!.DurationMinutes;

        var appt = new Appointment
        {
            Id = NewId(),
            ClientName = clientName.Trim(),
            ClientEmail = clientEmail.Trim(),
            ClientPhone = clientPhone.Trim(),
            Service = svc!.Name,
            Start = start,
            End = start.AddMinutes(duration),
            Notes = notes.Trim(),
            CreatedAt = _now(),
        };
        _appointments.Add(appt);
        Save();
        WriteInvite(appt);
        return (appt, null);
    }

    public (Appointment? Appointment, string? Error) Reschedule(string id, DateTime newStart)
    {
        var appt = GetById(id);
        if (appt is null || !appt.IsActive) return (null, $"No active appointment with id {id}.");

        var duration = (int)(appt.End - appt.Start).TotalMinutes;
        var error = CheckSlot(newStart, duration, excludeId: appt.Id);
        if (error is not null) return (null, error);

        appt.Start = newStart;
        appt.End = newStart.AddMinutes(duration);
        appt.Sequence++;
        Save();
        WriteInvite(appt);
        return (appt, null);
    }

    public (Appointment? Appointment, string? Error) Cancel(string id)
    {
        var appt = GetById(id);
        if (appt is null || !appt.IsActive) return (null, $"No active appointment with id {id}.");

        appt.Status = "cancelled";
        appt.Sequence++;
        Save();
        WriteInvite(appt);
        return (appt, null);
    }

    // ---------- Helpers ----------

    private string? ValidateBooking(string clientName, string clientEmail, string clientPhone,
        string service, DateTime start, int? durationMinutes, out ServiceDefinition? svc)
    {
        svc = null;
        if (string.IsNullOrWhiteSpace(clientName)) return "Client name is required.";
        if (string.IsNullOrWhiteSpace(clientEmail) && string.IsNullOrWhiteSpace(clientPhone))
            return "An email or phone number is required.";

        svc = _config.Services.FirstOrDefault(s => s.Name.Equals(service.Trim(), StringComparison.OrdinalIgnoreCase));
        if (svc is null)
            return $"Unknown service \"{service}\". Offered: {string.Join(", ", _config.Services.Select(s => s.Name))}.";

        return CheckSlot(start, durationMinutes ?? svc.DurationMinutes, excludeId: null);
    }

    private string? CheckSlot(DateTime start, int durationMinutes, string? excludeId)
    {
        if (durationMinutes <= 0) return "Duration must be positive.";
        var end = start.AddMinutes(durationMinutes);
        var now = _now();

        if (start < now.AddMinutes(_config.MinNoticeMinutes))
            return $"Appointments need at least {_config.MinNoticeMinutes} minutes' notice.";
        if (start.Date > now.Date.AddDays(_config.MaxDaysAhead))
            return $"Bookings are only open up to {_config.MaxDaysAhead} days ahead.";

        var hours = _config.HoursFor(start.DayOfWeek);
        if (hours is null) return $"Closed on {start.DayOfWeek}s.";
        var open = start.Date + hours.Value.Open.ToTimeSpan();
        var close = start.Date + hours.Value.Close.ToTimeSpan();
        if (start < open || end > close)
            return $"Outside working hours ({hours.Value.Open:HH\\:mm}-{hours.Value.Close:HH\\:mm} on {start.DayOfWeek}s).";

        var clash = Overlaps(start, end, excludeId);
        return clash is null ? null : $"That time overlaps another appointment ({clash.Start:HH:mm}-{clash.End:HH:mm}).";
    }

    private Appointment? Overlaps(DateTime start, DateTime end, string? excludeId) =>
        _appointments.FirstOrDefault(a => a.IsActive && a.Id != excludeId && a.Start < end && start < a.End);

    private string NewId()
    {
        string id;
        do { id = "APT-" + Random.Shared.Next(0, 1_000_000).ToString("D6"); }
        while (_appointments.Any(a => a.Id == id));
        return id;
    }

    private static string Digits(string s) => new(s.Where(char.IsDigit).ToArray());

    private void Save()
    {
        // Write to a temp file first so a crash never leaves a half-written store.
        var tmp = _storePath + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(_appointments, BookingConfig.JsonOptions));
        File.Move(tmp, _storePath, overwrite: true);
    }

    private void WriteInvite(Appointment appt)
    {
        var path = Path.Combine(_inviteDir, $"{appt.Id}.ics");
        File.WriteAllText(path, IcsWriter.Build(appt, _config, _now()));
        InviteWritten?.Invoke(path);
    }
}
