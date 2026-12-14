using System.Text.Json;

namespace Backend.Models;

public record ChatRequest(string SessionId, int DomainId, string Message);

public record ToolCallTrace(string Name, string Arguments, string Result);

public record BookingDto(
    int Id, string Reference, int DomainId, string DomainName, string CustomerName,
    DateTime ScheduledDateTime, JsonElement Details, string Status,
    DateTime CreatedAt, DateTime? UpdatedAt)
{
    public static BookingDto From(Booking b) => new(
        b.Id, b.Reference, b.DomainId, b.Domain?.Name ?? "", b.CustomerName, b.ScheduledDateTime,
        ParseDetails(b.DetailsJson), b.Status, b.CreatedAt, b.UpdatedAt);

    static JsonElement ParseDetails(string json)
    {
        try { return JsonDocument.Parse(json).RootElement.Clone(); }
        catch { return JsonDocument.Parse("{}").RootElement.Clone(); }
    }
}

public record RequiredField(string Key, string Label, string Description);

public record DomainDto(int Id, string Name, string Category, string SystemInstructions,
    List<RequiredField> RequiredFields, List<string> QuickPrompts);

public record ChatResponse(
    string Reply,
    BookingDto? Booking,
    Dictionary<string, string> CollectedFields,
    List<string> MissingFields,
    List<ToolCallTrace> ToolCalls,
    string Mode);
