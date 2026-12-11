namespace AppointmentAgent;

/// <summary>One AI provider (Claude or Gemini) driving the booking chat.</summary>
public interface IBookingAgent
{
    /// <summary>Shown at startup, e.g. "Gemini (gemini-3.5-flash-lite)".</summary>
    string DisplayName { get; }

    /// <summary>
    /// Handles one client message: calls the AI, runs the tools it asks for, prints its replies.
    /// Throws TurnAbortedException with a friendly message on failure; the conversation is then
    /// rolled back to how it was before this message.
    /// </summary>
    Task RunTurn(string userText);
}

/// <summary>A turn that could not finish. The message is safe to show to the user.</summary>
public sealed class TurnAbortedException(string message) : Exception(message);

public static class AgentCommon
{
    public const int MaxToolRoundsPerTurn = 12;

    public static string BuildSystemPrompt(BookingConfig config, DateTime now)
    {
        var hours = string.Join("\n", Enum.GetValues<DayOfWeek>()
            .Select(d => (Day: d, Hours: config.HoursFor(d)))
            .Select(x => $"- {x.Day}: {(x.Hours is { } h ? $"{h.Open:HH\\:mm}-{h.Close:HH\\:mm}" : "closed")}"));
        var services = string.Join("\n", config.Services.Select(s => $"- {s.Name} ({s.DurationMinutes} min)"));

        return $"""
            You are the friendly appointment assistant for {config.BusinessName}. You chat with clients in a
            terminal to book, reschedule, cancel or look up appointments.

            Today is {now:dddd, yyyy-MM-dd} and the local time is {now:HH:mm} ({TimeZoneInfo.Local.DisplayName}).
            Resolve relative dates like "tomorrow" or "next Tuesday" against today's date, and state the exact
            date back to the client.

            Services:
            {services}

            Opening hours:
            {hours}
            Clients need at least {config.MinNoticeMinutes} minutes' notice and can book up to {config.MaxDaysAhead} days ahead.

            How to work:
            - To book you need: full name, an email or phone number, the service, and a date and time.
              Ask for what's missing, a couple of items at a time.
            - Always call check_availability before offering times. Offer only times it returned, a few at a time.
            - As soon as you have every detail, call book_appointment, reschedule_appointment or cancel_appointment.
              The app itself shows the details to the client and asks them to confirm, so don't ask for
              confirmation yourself. If the result says the client did not confirm, ask what they'd like to change.
            - For changes or cancellations, find the booking first with find_appointments and confirm it is theirs
              (matching name plus email, phone or booking id).
            - After booking, give the booking id and the date and time.
            - If a tool returns an error, explain it plainly and suggest an alternative.
            - Reply in the same language the client writes in.
            - Keep replies short and plain: this is a terminal, so don't use markdown tables or headings.
            """;
    }

    /// <summary>
    /// Reads an environment variable. On Windows, also checks the user-level value, so a key saved with
    /// `setx` works even in a terminal that was opened before it was set.
    /// </summary>
    public static string? GetEnv(string name)
    {
        var value = Environment.GetEnvironmentVariable(name);
        if (string.IsNullOrWhiteSpace(value) && OperatingSystem.IsWindows())
            value = Environment.GetEnvironmentVariable(name, EnvironmentVariableTarget.User);
        return string.IsNullOrWhiteSpace(value) ? null : value.Trim();
    }

    public static void WriteAgent(string text)
    {
        Console.ForegroundColor = ConsoleColor.Green;
        Console.Write("\nAssistant: ");
        Console.ResetColor();
        Console.WriteLine(text.Trim());
    }

    public static void WriteError(string text)
    {
        Console.ForegroundColor = ConsoleColor.Red;
        Console.WriteLine($"\n[{text}]");
        Console.ResetColor();
    }
}
