using System.ComponentModel;
using System.Globalization;
using System.Text.Json;

namespace AppointmentAgent;

// One booked appointment.
public record Appointment(string Id, string Name, string Phone, string Service, DateTime Start);

// Keeps appointments in a plain JSON file (no database).
// Each public method with [Description] becomes a tool the AI can call.
public class AppointmentStore
{
    private static readonly string[] Services = ["Consultation", "Check-up", "Follow-up"];
    private const int OpenHour = 9;    // 9 AM
    private const int CloseHour = 17;  // 5 PM (last slot starts 4:30 PM)
    private const int SlotMinutes = 30;

    private readonly string _filePath;
    private readonly JsonSerializerOptions _json = new() { WriteIndented = true };
    private readonly object _fileLock = new();

    public AppointmentStore(string filePath) => _filePath = filePath;

    [Description("Get today's date and time. Use this to understand words like 'today' or 'tomorrow'.")]
    public string GetToday() => DateTime.Now.ToString("dddd, yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture);

    [Description("List the services that can be booked.")]
    public string ListServices() => string.Join(", ", Services);

    [Description("Get the free 30-minute time slots for one date. Date format: yyyy-MM-dd.")]
    public string GetFreeSlots([Description("Date in yyyy-MM-dd format")] string date)
    {
        if (!TryParseDate(date, out var day)) return "Error: date must be in yyyy-MM-dd format.";
        if (day.Date < DateTime.Today) return "Error: that date is in the past.";
        if (day.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday) return "Closed on weekends.";

        var booked = Load().Select(a => a.Start).ToHashSet();
        var free = AllSlots(day).Where(s => !booked.Contains(s) && s > DateTime.Now)
                                .Select(s => s.ToString("HH:mm")).ToList();
        return free.Count == 0 ? "No free slots on this date." : "Free slots: " + string.Join(", ", free);
    }

    [Description("Book an appointment. Only call this after the user has given name, phone, service, date and time, and has confirmed.")]
    public string BookAppointment(
        [Description("Customer full name")] string name,
        [Description("Customer phone number")] string phone,
        [Description("One of the services from ListServices")] string service,
        [Description("Date in yyyy-MM-dd format")] string date,
        [Description("Start time in HH:mm 24-hour format, e.g. 14:30")] string time)
    {
        if (string.IsNullOrWhiteSpace(name) || string.IsNullOrWhiteSpace(phone)) return "Error: name and phone are required.";
        var svc = Services.FirstOrDefault(s => s.Equals(service.Trim(), StringComparison.OrdinalIgnoreCase));
        if (svc is null) return "Error: unknown service. Choose one of: " + ListServices();
        if (!TryParseDate(date, out var day)) return "Error: date must be in yyyy-MM-dd format.";
        if (!TimeSpan.TryParseExact(time, @"hh\:mm", CultureInfo.InvariantCulture, out var t)) return "Error: time must be HH:mm.";

        var start = day.Date + t;
        if (!AllSlots(day).Contains(start)) return "Error: not a valid slot. Use GetFreeSlots first.";
        if (start <= DateTime.Now) return "Error: that time is in the past.";

        lock (_fileLock)   // two people chatting at once must not book the same slot
        {
            var all = Load();
            if (all.Any(a => a.Start == start)) return "Error: this slot is already booked. Use GetFreeSlots to pick another.";

            var appt = new Appointment(NewId(), name.Trim(), phone.Trim(), svc, start);
            all.Add(appt);
            Save(all);
            return $"Booked. Booking ID: {appt.Id}. {svc} for {appt.Name} on {start:dddd yyyy-MM-dd} at {start:HH:mm}.";
        }
    }

    [Description("Find all appointments booked with a phone number.")]
    public string FindAppointments([Description("Customer phone number")] string phone)
    {
        var mine = Load().Where(a => a.Phone == phone.Trim()).OrderBy(a => a.Start).ToList();
        if (mine.Count == 0) return "No appointments found for this phone number.";
        return string.Join("\n", mine.Select(a => $"{a.Id}: {a.Service} on {a.Start:yyyy-MM-dd} at {a.Start:HH:mm} ({a.Name})"));
    }

    [Description("Cancel an appointment by its booking ID. Only call this after the user has confirmed.")]
    public string CancelAppointment([Description("Booking ID, e.g. A1B2C3")] string bookingId)
    {
        lock (_fileLock)
        {
            var all = Load();
            var appt = all.FirstOrDefault(a => a.Id.Equals(bookingId.Trim(), StringComparison.OrdinalIgnoreCase));
            if (appt is null) return "Error: no booking with that ID.";
            all.Remove(appt);
            Save(all);
            return $"Cancelled booking {appt.Id} ({appt.Service} on {appt.Start:yyyy-MM-dd} at {appt.Start:HH:mm}).";
        }
    }

    // For the web page's side panel. Not a tool for the AI.
    public List<Appointment> GetUpcoming() =>
        Load().Where(a => a.Start >= DateTime.Now).OrderBy(a => a.Start).ToList();

    // ---------- helpers ----------

    private static IEnumerable<DateTime> AllSlots(DateTime day)
    {
        for (var s = day.Date.AddHours(OpenHour); s < day.Date.AddHours(CloseHour); s = s.AddMinutes(SlotMinutes))
            yield return s;
    }

    private static bool TryParseDate(string text, out DateTime day) =>
        DateTime.TryParseExact(text?.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out day);

    private static string NewId() => Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();

    private List<Appointment> Load()
    {
        if (!File.Exists(_filePath)) return [];
        return JsonSerializer.Deserialize<List<Appointment>>(File.ReadAllText(_filePath)) ?? [];
    }

    private void Save(List<Appointment> all) =>
        File.WriteAllText(_filePath, JsonSerializer.Serialize(all.OrderBy(a => a.Start), _json));
}
