using System.Text.Json.Nodes;
using BookingAgent.Abstractions;

namespace BookingAgent.Providers;

public class HealthcareProvider(InMemoryBookingStore store) : IBookingProvider
{
    private static readonly string[] Doctors = ["Dr. Sharma (General)", "Dr. Gill (Cardiology)", "Dr. Kaur (Dermatology)"];
    private static readonly string[] Times = ["09:00", "10:30", "14:00", "16:30"];

    public string Name => "Healthcare";

    public string SystemPrompt => """
        You book patient appointments for a clinic.
        Collect: specialty or doctor, preferred date, and a time slot. The patient is already logged in,
        so never ask for patient id. Do not give medical advice or diagnoses. For emergencies, tell the
        patient to call local emergency services right away. Only collect what is needed for the booking.
        """;

    public JsonObject SearchSchema => JsonNode.Parse("""
        {"type":"object","properties":{
          "doctor_or_specialty":{"type":"string","description":"Doctor name or specialty, e.g. cardiology"},
          "date":{"type":"string","description":"YYYY-MM-DD"}},
         "required":["date"]}
        """)!.AsObject();

    public JsonObject BookingSchema => JsonNode.Parse("""
        {"type":"object","properties":{
          "doctor":{"type":"string"},
          "date":{"type":"string","description":"YYYY-MM-DD"},
          "time":{"type":"string","description":"HH:mm, must come from search results"},
          "reason":{"type":"string","description":"Short reason for visit"}},
         "required":["doctor","date","time"]}
        """)!.AsObject();

    private static string Key(JsonObject d) => $"{d["doctor"]}|{d["date"]}|{d["time"]}";

    public Task<string> SearchAsync(JsonObject c, UserContext user, CancellationToken ct)
    {
        var q = c["doctor_or_specialty"]?.ToString() ?? "";
        var date = c["date"]?.ToString() ?? "";
        var lines = new List<string>();
        foreach (var doc in Doctors.Where(d => q == "" || d.Contains(q, StringComparison.OrdinalIgnoreCase)))
            foreach (var t in Times.Where(t => !store.IsTaken($"{doc}|{date}|{t}")))
                lines.Add($"{doc} on {date} at {t}");
        return Task.FromResult(lines.Count == 0 ? "No slots found." : string.Join("\n", lines));
    }

    public Task<ValidationResult> ValidateAsync(JsonObject d, UserContext user, CancellationToken ct)
    {
        if (!DateOnly.TryParse(d["date"]?.ToString(), out var date) || date < DateOnly.FromDateTime(DateTime.Today))
            return Task.FromResult(new ValidationResult(false, "Date is invalid or in the past."));
        var doctor = d["doctor"]?.ToString() ?? "";
        var time = d["time"]?.ToString() ?? "";
        if (!Doctors.Contains(doctor) || !Times.Contains(time))
            return Task.FromResult(new ValidationResult(false, "Unknown doctor or time. Use values from search results."));
        if (store.IsTaken(Key(d)))
            return Task.FromResult(new ValidationResult(false, "That slot is no longer available."));
        return Task.FromResult(new ValidationResult(true,
            $"Appointment with {doctor} on {date:yyyy-MM-dd} at {time}. Reason: {d["reason"] ?? "not given"}."));
    }

    public Task<BookingResult> CreateAsync(JsonObject d, UserContext user, string idemKey, CancellationToken ct) =>
        Task.FromResult(store.Create(user.UserId, idemKey, $"{Key(d)} ({d["reason"]})", Key(d)));

    public Task<string> GetAsync(string id, UserContext user, CancellationToken ct)
    {
        var b = store.GetOwned(id, user.UserId);
        return Task.FromResult(b is null ? "Booking not found." : $"{b.Id}: {b.Description}{(b.Cancelled ? " (cancelled)" : "")}");
    }

    public Task<BookingResult> CancelAsync(string id, UserContext user, CancellationToken ct)
    {
        var b = store.GetOwned(id, user.UserId);
        if (b is null) return Task.FromResult(new BookingResult(false, id, "Booking not found."));
        var resource = b.Description.Split(" (")[0];
        return Task.FromResult(store.Cancel(id, user.UserId, resource)
            ? new BookingResult(true, id, "Appointment cancelled.")
            : new BookingResult(false, id, "Could not cancel (already cancelled?)."));
    }
}
