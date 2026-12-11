using System.Text;
using System.Text.RegularExpressions;
using HotelAgent.Api.Data;
using HotelAgent.Api.Models;

namespace HotelAgent.Api.Services;

/// <summary>
/// Built-in conversational booking agent backed directly by PostgreSQL.
/// Used automatically when no external LLM API key is configured (or as a fallback on rate limit/errors),
/// so the full college project flow works end-to-end without spending any credits.
/// </summary>
public sealed class SmartFallbackAgent
{
    private sealed class SessionState
    {
        public string? City { get; set; }
        public int? SelectedHotelId { get; set; }
        public string? SelectedHotelName { get; set; }
        public string? PreferredCategory { get; set; }
        public string? SuggestedAlternativeCategory { get; set; }
        public string? GuestName { get; set; }
        public int RoomsCount { get; set; } = 1;
        public bool AwaitingAlternativeConfirmation { get; set; }
        public bool AwaitingGuestName { get; set; }
        public bool AwaitingFinalConfirmation { get; set; }
    }

    private readonly Dictionary<string, SessionState> _states = new();
    private readonly Lock _lock = new();

    public async Task<(string Reply, BookingSummary? Booking, List<string> ToolsUsed)> HandleTurnAsync(
        string sessionId,
        string userMessage,
        HotelDatabaseService db,
        CancellationToken ct)
    {
        SessionState state;
        lock (_lock)
        {
            if (!_states.TryGetValue(sessionId, out state!))
            {
                state = new SessionState();
                _states[sessionId] = state;
            }
        }

        var toolsUsed = new List<string>();
        var text = userMessage.Trim();
        var lower = text.ToLowerInvariant();

        // Handle direct booking list / cancellation requests
        if (Regex.IsMatch(lower, @"\b(my bookings|show bookings|list bookings|all bookings)\b"))
        {
            toolsUsed.Add("get_bookings");
            var bookingsJson = await db.GetBookingsJsonAsync(null, ct);
            return ($"Here are the recent bookings in the database:\n```json\n{bookingsJson}\n```", null, toolsUsed);
        }

        var cancelMatch = Regex.Match(text, @"\b(BK-\d{6})\b", RegexOptions.IgnoreCase);
        if (lower.Contains("cancel") && cancelMatch.Success)
        {
            toolsUsed.Add("cancel_booking");
            var (_, cancelMsg) = await db.CancelBookingAsync(cancelMatch.Groups[1].Value, ct);
            return (cancelMsg, null, toolsUsed);
        }

        if (lower.Contains("reset") || lower.Contains("start over"))
        {
            ResetState(state);
            return ("Sure, let's start fresh! Where would you like to book a hotel room?", null, toolsUsed);
        }

        // Load hotels from PostgreSQL so all matching uses real database data
        toolsUsed.Add("search_hotels");
        var allHotels = await db.SearchHotelsAsync(null, ct);

        // Extract any entities mentioned in the latest message
        ExtractHotelOrLocation(text, lower, allHotels, state);
        ExtractCategory(lower, state);
        ExtractGuestName(text, lower, state);
        ExtractRoomsCount(lower, state);

        // If user was asked whether to book the suggested alternative (e.g., Master Bedroom)
        if (state.AwaitingAlternativeConfirmation)
        {
            if (IsAffirmative(lower))
            {
                state.PreferredCategory = state.SuggestedAlternativeCategory;
                state.SuggestedAlternativeCategory = null;
                state.AwaitingAlternativeConfirmation = false;
            }
            else if (IsNegative(lower))
            {
                state.AwaitingAlternativeConfirmation = false;
                state.SuggestedAlternativeCategory = null;
                state.PreferredCategory = null;
                var hotel = allHotels.FirstOrDefault(h => h.Id == state.SelectedHotelId);
                var avail = hotel?.Categories.Where(c => c.AvailableRooms > 0)
                    .Select(c => $"{c.CategoryName} ({c.AvailableRooms} left at ₹{c.PricePerNight:N0}/night)")
                    .ToList() ?? [];
                return (
                    avail.Count > 0
                        ? $"No problem! At {state.SelectedHotelName}, we also have: {string.Join(", ", avail)}. Which room category would you prefer?"
                        : $"No problem! Would you like to check another location or hotel?",
                    null,
                    toolsUsed);
            }
        }

        // If we were waiting specifically for guest name and the user just typed a name (e.g. "Vikalp Tomar")
        if (state.AwaitingGuestName && string.IsNullOrWhiteSpace(state.GuestName))
        {
            var candidate = CleanPossibleName(text);
            if (!string.IsNullOrWhiteSpace(candidate))
            {
                state.GuestName = candidate;
                state.AwaitingGuestName = false;
            }
        }

        // Step 1: Location / Hotel missing
        if (state.SelectedHotelId is null)
        {
            if (string.IsNullOrWhiteSpace(state.City))
            {
                var locations = allHotels
                    .Select(h => $"{h.City} ({h.Location})")
                    .Distinct()
                    .ToList();

                return (
                    $"I'd be happy to help you book a room! Which location or city are you looking for?\n\nAvailable locations right now: {string.Join(", ", locations)}.",
                    null,
                    toolsUsed);
            }

            var cityHotels = allHotels
                .Where(h => h.City.Equals(state.City, StringComparison.OrdinalIgnoreCase))
                .ToList();

            if (cityHotels.Count == 1)
            {
                state.SelectedHotelId = cityHotels[0].Id;
                state.SelectedHotelName = cityHotels[0].Name;
            }
            else if (cityHotels.Count > 1)
            {
                // If user already picked a room preference, check which hotel in that city has it or ask them to pick
                var sb = new StringBuilder();
                sb.AppendLine($"Great! We have {cityHotels.Count} hotels in {state.City}:");
                foreach (var h in cityHotels)
                {
                    var roomSummary = string.Join(", ", h.Categories.Select(c =>
                        c.AvailableRooms > 0
                            ? $"{c.CategoryName}: {c.AvailableRooms} available (₹{c.PricePerNight:N0})"
                            : $"{c.CategoryName}: Unavailable"));
                    sb.AppendLine($"- **{h.Name}** ({h.Location}) — {roomSummary}");
                }
                sb.Append("\nWhich hotel would you like, and what room preference do you have?");
                return (sb.ToString(), null, toolsUsed);
            }
        }

        var selectedHotel = allHotels.FirstOrDefault(h => h.Id == state.SelectedHotelId);
        if (selectedHotel is null)
        {
            ResetState(state);
            return ("I couldn't find that hotel in the database. Which city would you like to stay in?", null, toolsUsed);
        }

        // Step 2: Room preference missing
        if (string.IsNullOrWhiteSpace(state.PreferredCategory))
        {
            var catList = selectedHotel.Categories
                .Select(c => c.AvailableRooms > 0
                    ? $"{c.CategoryName} ({c.AvailableRooms} available, ₹{c.PricePerNight:N0}/night)"
                    : $"{c.CategoryName} (Currently unavailable)")
                .ToList();

            return (
                $"Got it — **{selectedHotel.Name}** in {selectedHotel.City} ({selectedHotel.Location}). Which type of room preference do you have?\n\nOptions here:\n- {string.Join("\n- ", catList)}",
                null,
                toolsUsed);
        }

        // Step 3: Check availability in database for selected hotel + preferred category
        toolsUsed.Add("check_room_availability");
        var chosenCategory = selectedHotel.Categories.FirstOrDefault(c =>
            c.CategoryName.Equals(state.PreferredCategory, StringComparison.OrdinalIgnoreCase));

        if (chosenCategory is null)
        {
            var availableNames = selectedHotel.Categories.Select(c => c.CategoryName);
            state.PreferredCategory = null;
            return (
                $"{selectedHotel.Name} doesn't have that room category. Available categories there are: {string.Join(", ", availableNames)}. Which one would you prefer?",
                null,
                toolsUsed);
        }

        if (chosenCategory.AvailableRooms < state.RoomsCount)
        {
            // Suggest best available alternative (prefer Master Bedroom if available, else next higher/available category)
            var alt = selectedHotel.Categories
                .Where(c => c.AvailableRooms >= state.RoomsCount && c.Id != chosenCategory.Id)
                .OrderByDescending(c => c.CategoryName.Equals("Master Bedroom", StringComparison.OrdinalIgnoreCase))
                .ThenBy(c => c.PricePerNight)
                .FirstOrDefault();

            if (alt is not null)
            {
                state.SuggestedAlternativeCategory = alt.CategoryName;
                state.AwaitingAlternativeConfirmation = true;
                return (
                    $"The **{chosenCategory.CategoryName}** room at **{selectedHotel.Name}** is unavailable for now ({chosenCategory.AvailableRooms} available). Should I book a **{alt.CategoryName}** for now? ({alt.AvailableRooms} rooms available at ₹{alt.PricePerNight:N0}/night)",
                    null,
                    toolsUsed);
            }

            return (
                $"Sorry, the **{chosenCategory.CategoryName}** room at **{selectedHotel.Name}** is unavailable right now and no other rooms are available at this hotel. Would you like to check another hotel or city?",
                null,
                toolsUsed);
        }

        // Step 4: Ask for guest name if missing
        if (string.IsNullOrWhiteSpace(state.GuestName))
        {
            state.AwaitingGuestName = true;
            return (
                $"Good news! **{chosenCategory.CategoryName}** at **{selectedHotel.Name}** has **{chosenCategory.AvailableRooms} room(s)** available at ₹{chosenCategory.PricePerNight:N0}/night. Under whose name should I book the room?",
                null,
                toolsUsed);
        }

        // Step 5: Book the room in PostgreSQL!
        toolsUsed.Add("book_room");
        var (success, bookMsg, summary) = await db.BookRoomAsync(
            selectedHotel.Id,
            chosenCategory.CategoryName,
            state.GuestName,
            state.RoomsCount,
            null,
            null,
            ct);

        if (success && summary is not null)
        {
            ResetState(state);
            return (
                $"Room is booked! Here are your confirmation details:\n" +
                $"- **Booking Code:** `{summary.BookingCode}`\n" +
                $"- **Guest Name:** {summary.GuestName}\n" +
                $"- **Hotel:** {summary.HotelName} ({summary.City})\n" +
                $"- **Room Category:** {summary.CategoryName}\n" +
                $"- **Rooms Booked:** {summary.RoomsBooked}\n" +
                $"- **Rate:** ₹{summary.PricePerNight:N0}/night\n" +
                $"- **Status:** {summary.Status}\n\n" +
                $"Would you like to book another room or check anything else?",
                summary,
                toolsUsed);
        }

        return (bookMsg, null, toolsUsed);
    }

    private static void ResetState(SessionState s)
    {
        s.City = null;
        s.SelectedHotelId = null;
        s.SelectedHotelName = null;
        s.PreferredCategory = null;
        s.SuggestedAlternativeCategory = null;
        s.GuestName = null;
        s.RoomsCount = 1;
        s.AwaitingAlternativeConfirmation = false;
        s.AwaitingGuestName = false;
        s.AwaitingFinalConfirmation = false;
    }

    private static void ExtractHotelOrLocation(string text, string lower, List<HotelDto> hotels, SessionState state)
    {
        foreach (var hotel in hotels)
        {
            if (lower.Contains(hotel.Name.ToLowerInvariant()) ||
                lower.Contains(hotel.Location.ToLowerInvariant()))
            {
                state.SelectedHotelId = hotel.Id;
                state.SelectedHotelName = hotel.Name;
                state.City = hotel.City;
                return;
            }
        }

        foreach (var city in hotels.Select(h => h.City).Distinct(StringComparer.OrdinalIgnoreCase))
        {
            if (Regex.IsMatch(lower, $@"\b{Regex.Escape(city.ToLowerInvariant())}\b"))
            {
                if (!string.Equals(state.City, city, StringComparison.OrdinalIgnoreCase))
                {
                    state.City = city;
                    state.SelectedHotelId = null;
                    state.SelectedHotelName = null;
                }
                return;
            }
        }
    }

    private static void ExtractCategory(string lower, SessionState state)
    {
        if (lower.Contains("master bedroom") || lower.Contains("master room") || lower.Contains("master"))
            state.PreferredCategory = "Master Bedroom";
        else if (lower.Contains("deluxe") || lower.Contains("delux"))
            state.PreferredCategory = "Deluxe";
        else if (lower.Contains("suite"))
            state.PreferredCategory = "Suite";
        else if (lower.Contains("standard") || lower.Contains("normal") || lower.Contains("basic"))
            state.PreferredCategory = "Standard";
    }

    private static void ExtractGuestName(string text, string lower, SessionState state)
    {
        var match = Regex.Match(
            text,
            @"(?:under\s+(?:the\s+name\s+)?|my\s+name\s+is\s+|for\s+guest\s+|name\s*[:\-]\s*|book\s+(?:it\s+)?for\s+)([A-Za-z][A-Za-z .'-]{1,40})",
            RegexOptions.IgnoreCase);

        if (match.Success)
        {
            var raw = match.Groups[1].Value.Trim();
            raw = Regex.Replace(raw, @"\b(please|now|for now|today|tomorrow)\b.*$", "", RegexOptions.IgnoreCase).Trim();
            if (!string.IsNullOrWhiteSpace(raw) && !IsCategoryWord(raw))
                state.GuestName = raw;
        }
    }

    private static void ExtractRoomsCount(string lower, SessionState state)
    {
        var match = Regex.Match(lower, @"\b(\d+)\s+rooms?\b");
        if (match.Success && int.TryParse(match.Groups[1].Value, out var count) && count is >= 1 and <= 10)
        {
            state.RoomsCount = count;
        }
    }

    private static string? CleanPossibleName(string text)
    {
        var cleaned = Regex.Replace(text, @"^(my name is|it's|its|i am|book under|under)\s+", "", RegexOptions.IgnoreCase).Trim();
        cleaned = cleaned.Trim('.', ',', '!', '?');
        if (cleaned.Length is >= 2 and <= 50 &&
            !IsAffirmative(cleaned.ToLowerInvariant()) &&
            !IsNegative(cleaned.ToLowerInvariant()) &&
            !IsCategoryWord(cleaned))
        {
            return cleaned;
        }
        return null;
    }

    private static bool IsCategoryWord(string s)
    {
        var l = s.ToLowerInvariant();
        return l.Contains("delux") || l.Contains("master") || l.Contains("suite") || l.Contains("standard") || l.Contains("room");
    }

    private static bool IsAffirmative(string lower) =>
        Regex.IsMatch(lower, @"\b(yes|yeah|yep|sure|ok|okay|book it|go ahead|please do|confirm|proceed)\b");

    private static bool IsNegative(string lower) =>
        Regex.IsMatch(lower, @"\b(no|nope|nah|cancel|don't|do not|skip|other)\b");
}
