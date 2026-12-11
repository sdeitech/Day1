namespace HotelAgent.Api.Models;

public sealed record ChatRequest(string? SessionId, string Message);

public sealed record ChatResponse(
    string SessionId,
    string Reply,
    string Mode,
    BookingSummary? Booking = null,
    IReadOnlyList<string>? ToolsUsed = null);

public sealed record BookingSummary(
    string BookingCode,
    string HotelName,
    string City,
    string CategoryName,
    string GuestName,
    int RoomsBooked,
    decimal PricePerNight,
    string Status);

public sealed record ConversationMessage(string Role, string Content);

public sealed class HotelDto
{
    public int Id { get; init; }
    public string Name { get; init; } = "";
    public string City { get; init; } = "";
    public string Location { get; init; } = "";
    public string Address { get; init; } = "";
    public decimal Rating { get; init; }
    public List<RoomCategoryDto> Categories { get; init; } = [];
}

public sealed class RoomCategoryDto
{
    public int Id { get; init; }
    public int HotelId { get; init; }
    public string CategoryName { get; init; } = "";
    public int TotalRooms { get; init; }
    public int AvailableRooms { get; init; }
    public decimal PricePerNight { get; init; }
    public string Amenities { get; init; } = "";
}
