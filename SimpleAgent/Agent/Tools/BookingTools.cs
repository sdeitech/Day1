using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;

namespace SimpleAgent.Agent.Tools;

public sealed record Booking(string Id, string Service, string Name, DateTimeOffset When, int PartySize, string? Notes, string Status);

/// <summary>
/// In-memory booking store, scoped per conversation. Placeholder for a real database:
/// everything here is lost when the app restarts.
/// </summary>
public sealed class BookingStore
{
    private readonly ConcurrentDictionary<string, ConcurrentDictionary<string, Booking>> _byConversation = new();

    public Booking Add(string conversationId, Booking booking)
    {
        _byConversation.GetOrAdd(conversationId, _ => new())[booking.Id] = booking;
        return booking;
    }

    public IReadOnlyList<Booking> List(string conversationId) =>
        _byConversation.TryGetValue(conversationId, out var map)
            ? map.Values.OrderBy(b => b.When).ToList()
            : [];

    public Booking? Cancel(string conversationId, string bookingId)
    {
        if (!_byConversation.TryGetValue(conversationId, out var map) || !map.TryGetValue(bookingId, out var b)) return null;
        var cancelled = b with { Status = "cancelled" };
        map[bookingId] = cancelled;
        return cancelled;
    }
}

public sealed class CreateBookingTool(BookingStore store, TimeProvider clock) : IAgentTool
{
    private static readonly string[] AllowedServices = ["restaurant", "hotel", "appointment", "meeting_room"];

    public string Name => "create_booking";

    public string Description =>
        "Create a booking/reservation. Only call this AFTER you have collected every required field and the user " +
        "has explicitly confirmed the summarised details (set user_confirmed=true only then). " +
        "Supported services: restaurant, hotel, appointment, meeting_room.";

    public JsonElement ParametersSchema { get; } = ToolInput.Schema(
        new()
        {
            ["service"] = new { type = "string", @enum = AllowedServices, description = "Type of booking" },
            ["name"] = new { type = "string", description = "Name the booking is under" },
            ["datetime"] = new { type = "string", description = "ISO 8601 local date-time, e.g. 2026-12-24T19:30" },
            ["party_size"] = new { type = "integer", minimum = 1, maximum = 20, description = "Number of people" },
            ["notes"] = new { type = "string", description = "Optional special requests" },
            ["user_confirmed"] = new { type = "boolean", description = "True only if the user explicitly confirmed these exact details" },
        },
        "service", "name", "datetime", "party_size", "user_confirmed");

    public Task<ToolOutcome> ExecuteAsync(IReadOnlyDictionary<string, JsonElement> input, ToolContext context, CancellationToken cancellationToken)
    {
        // Guardrail: human-in-the-loop confirmation before any side effect.
        if (!ToolInput.GetBool(input, "user_confirmed"))
            return Done(ToolOutcome.Fail("Booking not created: summarise the details and ask the user to confirm first."));

        var service = ToolInput.GetString(input, "service", 30, out var err);
        if (service is null) return Done(ToolOutcome.Fail(err!));
        if (!AllowedServices.Contains(service)) return Done(ToolOutcome.Fail($"Unsupported service '{service}'."));

        var name = ToolInput.GetString(input, "name", 80, out err);
        if (name is null) return Done(ToolOutcome.Fail(err!));

        var whenText = ToolInput.GetString(input, "datetime", 40, out err);
        if (whenText is null) return Done(ToolOutcome.Fail(err!));
        if (!DateTimeOffset.TryParse(whenText, CultureInfo.InvariantCulture, DateTimeStyles.AssumeLocal, out var when))
            return Done(ToolOutcome.Fail("'datetime' must be an ISO 8601 date-time like 2026-12-24T19:30."));

        var now = clock.GetLocalNow();
        if (when < now) return Done(ToolOutcome.Fail("The booking time is in the past."));
        if (when > now.AddYears(1)) return Done(ToolOutcome.Fail("Bookings can be made at most one year ahead."));

        var party = ToolInput.GetInt(input, "party_size", 1, 20, out err);
        if (party is null) return Done(ToolOutcome.Fail(err!));

        string? notes = null;
        if (input.ContainsKey("notes"))
        {
            notes = ToolInput.GetString(input, "notes", 300, out err);
            if (notes is null && err is not null && !err.Contains("empty")) return Done(ToolOutcome.Fail(err));
        }

        if (store.List(context.ConversationId).Count(b => b.Status == "confirmed") >= 10)
            return Done(ToolOutcome.Fail("Limit of 10 active bookings per conversation reached."));

        var booking = store.Add(context.ConversationId, new Booking(
            Id: "BK-" + Guid.NewGuid().ToString("N")[..6].ToUpperInvariant(),
            Service: service, Name: name, When: when, PartySize: party.Value, Notes: notes, Status: "confirmed"));

        return Done(ToolOutcome.Ok(new { booking, note = "Demo store: bookings are kept in memory only." }));
    }

    private static Task<ToolOutcome> Done(ToolOutcome o) => Task.FromResult(o);
}

public sealed class ListBookingsTool(BookingStore store) : IAgentTool
{
    public string Name => "list_bookings";

    public string Description => "List the bookings made in this conversation.";

    public JsonElement ParametersSchema { get; } = ToolInput.Schema();

    public Task<ToolOutcome> ExecuteAsync(IReadOnlyDictionary<string, JsonElement> input, ToolContext context, CancellationToken cancellationToken) =>
        Task.FromResult(ToolOutcome.Ok(new { bookings = store.List(context.ConversationId) }));
}

public sealed class CancelBookingTool(BookingStore store) : IAgentTool
{
    public string Name => "cancel_booking";

    public string Description =>
        "Cancel a booking by its id (e.g. BK-1A2B3C). Only call after the user explicitly confirms the cancellation.";

    public JsonElement ParametersSchema { get; } = ToolInput.Schema(
        new()
        {
            ["booking_id"] = new { type = "string", description = "Booking id" },
            ["user_confirmed"] = new { type = "boolean", description = "True only if the user explicitly confirmed the cancellation" },
        },
        "booking_id", "user_confirmed");

    public Task<ToolOutcome> ExecuteAsync(IReadOnlyDictionary<string, JsonElement> input, ToolContext context, CancellationToken cancellationToken)
    {
        if (!ToolInput.GetBool(input, "user_confirmed"))
            return Task.FromResult(ToolOutcome.Fail("Not cancelled: ask the user to confirm the cancellation first."));

        var id = ToolInput.GetString(input, "booking_id", 20, out var err);
        if (id is null) return Task.FromResult(ToolOutcome.Fail(err!));

        var result = store.Cancel(context.ConversationId, id.ToUpperInvariant());
        return Task.FromResult(result is null
            ? ToolOutcome.Fail($"No booking with id '{id}' in this conversation.")
            : ToolOutcome.Ok(new { booking = result }));
    }
}
