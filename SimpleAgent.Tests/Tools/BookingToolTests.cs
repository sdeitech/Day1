using System.Text.Json;
using SimpleAgent.Agent.Tools;

namespace SimpleAgent.Tests.Tools;

public class BookingToolTests
{
    private readonly BookingStore _store = new();
    private readonly CreateBookingTool _create;
    private readonly ListBookingsTool _list;
    private readonly CancelBookingTool _cancel;
    private static readonly ToolContext Ctx = new("conv-1");

    public BookingToolTests()
    {
        _create = new CreateBookingTool(_store, new FixedClock());   // now = 2026-12-11 10:00 UTC
        _list = new ListBookingsTool(_store);
        _cancel = new CancelBookingTool(_store);
    }

    private static Dictionary<string, object?> ValidRequest() => new()
    {
        ["service"] = "restaurant",
        ["name"] = "Asha",
        ["datetime"] = "2026-12-12T20:00:00+00:00",
        ["party_size"] = 4,
        ["notes"] = "Window seat",
        ["user_confirmed"] = true,
    };

    private Task<ToolOutcome> Create(Action<Dictionary<string, object?>>? change = null, ToolContext? ctx = null)
    {
        var req = ValidRequest();
        change?.Invoke(req);
        return _create.ExecuteAsync(Input.Of(req), ctx ?? Ctx, default);
    }

    private static string BookingId(ToolOutcome outcome)
    {
        using var json = JsonDocument.Parse(outcome.Content);
        return json.RootElement.GetProperty("booking").GetProperty("Id").GetString()!;
    }

    // ================= create_booking: positive =================

    [Fact]
    public async Task Creates_booking_with_valid_confirmed_details()
    {
        var result = await Create();

        Assert.False(result.IsError);
        var booking = Assert.Single(_store.List(Ctx.ConversationId));
        Assert.Equal("restaurant", booking.Service);
        Assert.Equal("Asha", booking.Name);
        Assert.Equal(4, booking.PartySize);
        Assert.Equal("Window seat", booking.Notes);
        Assert.Equal("confirmed", booking.Status);
        Assert.Matches("^BK-[0-9A-F]{6}$", booking.Id);
        Assert.Equal(booking.Id, BookingId(result));
    }

    [Theory]
    [InlineData("restaurant")]
    [InlineData("hotel")]
    [InlineData("appointment")]
    [InlineData("meeting_room")]
    public async Task Accepts_every_supported_service(string service)
    {
        Assert.False((await Create(r => r["service"] = service)).IsError);
    }

    [Fact]
    public async Task Notes_are_optional()
    {
        var result = await Create(r => r.Remove("notes"));

        Assert.False(result.IsError);
        Assert.Null(_store.List(Ctx.ConversationId)[0].Notes);
    }

    [Theory]
    [InlineData(1)]
    [InlineData(20)]
    public async Task Accepts_party_size_boundaries(int size)
    {
        Assert.False((await Create(r => r["party_size"] = size)).IsError);
    }

    // ================= create_booking: negative =================

    [Fact]
    public async Task Refuses_when_user_has_not_confirmed()
    {
        var result = await Create(r => r["user_confirmed"] = false);

        Assert.True(result.IsError);
        Assert.Contains("ask the user to confirm", result.Content);
        Assert.Empty(_store.List(Ctx.ConversationId));
    }

    [Fact]
    public async Task Refuses_when_confirmation_flag_missing()
    {
        Assert.True((await Create(r => r.Remove("user_confirmed"))).IsError);
        Assert.Empty(_store.List(Ctx.ConversationId));
    }

    [Fact]
    public async Task Rejects_unsupported_service()
    {
        var result = await Create(r => r["service"] = "flight");

        Assert.True(result.IsError);
        Assert.Contains("Unsupported service", result.Content);
    }

    [Theory]
    [InlineData("service")]
    [InlineData("name")]
    [InlineData("datetime")]
    [InlineData("party_size")]
    public async Task Rejects_missing_required_field(string field)
    {
        var result = await Create(r => r.Remove(field));

        Assert.True(result.IsError);
        Assert.Contains(field, result.Content);
        Assert.Empty(_store.List(Ctx.ConversationId));
    }

    [Theory]
    [InlineData("tomorrow evening")]
    [InlineData("32/13/2026")]
    public async Task Rejects_unparseable_datetime(string value)
    {
        var result = await Create(r => r["datetime"] = value);

        Assert.True(result.IsError);
        Assert.Contains("ISO 8601", result.Content);
    }

    [Fact]
    public async Task Rejects_datetime_in_the_past()
    {
        var result = await Create(r => r["datetime"] = "2026-12-11T09:59:00+00:00");

        Assert.True(result.IsError);
        Assert.Contains("in the past", result.Content);
    }

    [Fact]
    public async Task Rejects_datetime_more_than_a_year_ahead()
    {
        var result = await Create(r => r["datetime"] = "2027-12-12T10:00:00+00:00");

        Assert.True(result.IsError);
        Assert.Contains("one year ahead", result.Content);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(21)]
    public async Task Rejects_party_size_out_of_range(int size)
    {
        var result = await Create(r => r["party_size"] = size);

        Assert.True(result.IsError);
        Assert.Contains("between 1 and 20", result.Content);
    }

    [Fact]
    public async Task Rejects_overlong_name_and_notes()
    {
        Assert.True((await Create(r => r["name"] = new string('n', 81))).IsError);
        Assert.True((await Create(r => r["notes"] = new string('n', 301))).IsError);
        Assert.Empty(_store.List(Ctx.ConversationId));
    }

    [Fact]
    public async Task Enforces_limit_of_ten_active_bookings_per_conversation()
    {
        for (int i = 0; i < 10; i++)
            Assert.False((await Create()).IsError);

        var eleventh = await Create();

        Assert.True(eleventh.IsError);
        Assert.Contains("Limit of 10", eleventh.Content);
        Assert.Equal(10, _store.List(Ctx.ConversationId).Count);
    }

    // ================= list_bookings =================

    [Fact]
    public async Task List_is_empty_for_new_conversation()
    {
        var result = await _list.ExecuteAsync(Input.Empty, Ctx, default);

        Assert.False(result.IsError);
        using var json = JsonDocument.Parse(result.Content);
        Assert.Equal(0, json.RootElement.GetProperty("bookings").GetArrayLength());
    }

    [Fact]
    public async Task List_returns_bookings_sorted_by_date()
    {
        await Create(r => { r["name"] = "Later"; r["datetime"] = "2026-12-20T20:00:00+00:00"; });
        await Create(r => { r["name"] = "Sooner"; r["datetime"] = "2026-12-12T20:00:00+00:00"; });

        var result = await _list.ExecuteAsync(Input.Empty, Ctx, default);

        using var json = JsonDocument.Parse(result.Content);
        var names = json.RootElement.GetProperty("bookings").EnumerateArray().Select(b => b.GetProperty("Name").GetString()).ToList();
        Assert.Equal(["Sooner", "Later"], names);
    }

    [Fact]
    public async Task Bookings_are_isolated_between_conversations()
    {
        await Create();

        var other = await _list.ExecuteAsync(Input.Empty, new ToolContext("conv-2"), default);

        using var json = JsonDocument.Parse(other.Content);
        Assert.Equal(0, json.RootElement.GetProperty("bookings").GetArrayLength());
    }

    // ================= cancel_booking =================

    [Fact]
    public async Task Cancels_existing_booking_when_confirmed()
    {
        var id = BookingId(await Create());

        var result = await _cancel.ExecuteAsync(Input.Of(new { booking_id = id.ToLowerInvariant(), user_confirmed = true }), Ctx, default);

        Assert.False(result.IsError);
        Assert.Equal("cancelled", _store.List(Ctx.ConversationId)[0].Status);
    }

    [Fact]
    public async Task Cancelled_bookings_do_not_count_towards_limit()
    {
        var id = BookingId(await Create());
        await _cancel.ExecuteAsync(Input.Of(new { booking_id = id, user_confirmed = true }), Ctx, default);
        for (int i = 0; i < 9; i++) await Create();

        Assert.False((await Create()).IsError);   // 10th active booking still allowed
    }

    [Fact]
    public async Task Cancel_refuses_without_confirmation()
    {
        var id = BookingId(await Create());

        var result = await _cancel.ExecuteAsync(Input.Of(new { booking_id = id, user_confirmed = false }), Ctx, default);

        Assert.True(result.IsError);
        Assert.Equal("confirmed", _store.List(Ctx.ConversationId)[0].Status);
    }

    [Fact]
    public async Task Cancel_fails_for_unknown_id()
    {
        var result = await _cancel.ExecuteAsync(Input.Of(new { booking_id = "BK-000000", user_confirmed = true }), Ctx, default);

        Assert.True(result.IsError);
        Assert.Contains("No booking", result.Content);
    }

    [Fact]
    public async Task Cancel_cannot_touch_another_conversations_booking()
    {
        var id = BookingId(await Create());

        var result = await _cancel.ExecuteAsync(Input.Of(new { booking_id = id, user_confirmed = true }), new ToolContext("intruder"), default);

        Assert.True(result.IsError);
        Assert.Equal("confirmed", _store.List(Ctx.ConversationId)[0].Status);
    }
}
