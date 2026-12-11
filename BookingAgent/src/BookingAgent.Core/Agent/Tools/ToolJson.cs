using System.Text.Json;

namespace BookingAgent.Core.Agent.Tools;

internal static class ToolJson
{
    private static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
        WriteIndented = false,
    };

    public static string Serialize(object value) => JsonSerializer.Serialize(value, Options);

    public static ToolOutcome Ok(object payload, string summary) => new(false, Serialize(payload), summary);

    public static ToolOutcome Error(string message) => new(true, Serialize(new { error = message }), message);

    public static string Schema(object properties, params string[] required) =>
        Serialize(new { type = "object", properties, required });
}
