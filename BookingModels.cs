using System.Text.Json;
using System.Text.Json.Serialization;

namespace AppointmentAgent;

/// <summary>Settings for your business, loaded from booking-config.json.</summary>
public sealed class BookingConfig
{
    /// <summary>Which AI runs the chat: "gemini" (needs GEMINI_API_KEY) or "claude" (needs a Claude login or ANTHROPIC_API_KEY).</summary>
    public string Provider { get; set; } = "gemini";

    /// <summary>Gemini model id, used when Provider is "gemini".</summary>
    public string GeminiModel { get; set; } = "gemini-3.5-flash-lite";

    public string BusinessName { get; set; } = "My Business";

    /// <summary>Shown on calendar invites as the organizer. Optional.</summary>
    public string OwnerName { get; set; } = "";
    public string OwnerEmail { get; set; } = "";

    /// <summary>Address or "Online" - written into the calendar invite.</summary>
    public string Location { get; set; } = "";

    /// <summary>Opening hours per weekday, "HH:mm-HH:mm". Leave a day out (or empty) to close it.</summary>
    public Dictionary<string, string> WorkingHours { get; set; } = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Monday"] = "09:00-17:00",
        ["Tuesday"] = "09:00-17:00",
        ["Wednesday"] = "09:00-17:00",
        ["Thursday"] = "09:00-17:00",
        ["Friday"] = "09:00-17:00",
    };

    /// <summary>Gap between offered start times, in minutes.</summary>
    public int SlotMinutes { get; set; } = 30;

    /// <summary>Clients can't book closer to "now" than this.</summary>
    public int MinNoticeMinutes { get; set; } = 60;

    /// <summary>How far ahead clients may book.</summary>
    public int MaxDaysAhead { get; set; } = 60;

    public List<ServiceDefinition> Services { get; set; } =
    [
        new() { Name = "Consultation", DurationMinutes = 30 },
        new() { Name = "Extended session", DurationMinutes = 60 },
    ];

    /// <summary>
    /// After booking, cancelling or rescheduling, open the .ics invite with your default
    /// calendar app (Outlook, Windows Calendar...) so you can add it with one click.
    /// </summary>
    public bool OpenInviteAfterChange { get; set; } = true;

    public static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.Never,
    };

    /// <summary>Loads the config, creating a default file the first time.</summary>
    public static BookingConfig LoadOrCreate(string path)
    {
        if (!File.Exists(path))
        {
            var fresh = new BookingConfig();
            File.WriteAllText(path, JsonSerializer.Serialize(fresh, JsonOptions));
            return fresh;
        }

        var config = JsonSerializer.Deserialize<BookingConfig>(File.ReadAllText(path), JsonOptions)
                     ?? throw new InvalidDataException($"{path} is empty or invalid.");
        // Keep weekday lookups case-insensitive whatever the JSON contained.
        config.WorkingHours = new Dictionary<string, string>(config.WorkingHours, StringComparer.OrdinalIgnoreCase);
        return config;
    }

    /// <summary>Returns the open/close times for a day, or null if closed.</summary>
    public (TimeOnly Open, TimeOnly Close)? HoursFor(DayOfWeek day)
    {
        if (!WorkingHours.TryGetValue(day.ToString(), out var range) || string.IsNullOrWhiteSpace(range))
            return null;

        var parts = range.Split('-', StringSplitOptions.TrimEntries);
        if (parts.Length != 2 || !TimeOnly.TryParse(parts[0], out var open) || !TimeOnly.TryParse(parts[1], out var close) || close <= open)
            throw new InvalidDataException($"WorkingHours for {day} must look like \"09:00-17:00\", got \"{range}\".");

        return (open, close);
    }
}

public sealed class ServiceDefinition
{
    public string Name { get; set; } = "";
    public int DurationMinutes { get; set; } = 30;
}

public sealed class Appointment
{
    public string Id { get; set; } = "";
    public string ClientName { get; set; } = "";
    public string ClientEmail { get; set; } = "";
    public string ClientPhone { get; set; } = "";
    public string Service { get; set; } = "";

    /// <summary>Local time on this computer.</summary>
    public DateTime Start { get; set; }
    public DateTime End { get; set; }

    public string Notes { get; set; } = "";

    /// <summary>"booked" or "cancelled".</summary>
    public string Status { get; set; } = "booked";

    /// <summary>Bumped on every change so calendar apps update the existing event.</summary>
    public int Sequence { get; set; }

    public DateTime CreatedAt { get; set; }

    [JsonIgnore]
    public bool IsActive => Status == "booked";
}
