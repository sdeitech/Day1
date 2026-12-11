using System.Text.Json;

namespace SimpleAgent.Agent.Tools;

/// <summary>
/// Guardrail helpers: validate tool arguments the model produced before acting on them.
/// Never trust model-generated input more than user input.
/// </summary>
public static class ToolInput
{
    public static string? GetString(IReadOnlyDictionary<string, JsonElement> input, string key, int maxLength, out string? error)
    {
        error = null;
        if (!input.TryGetValue(key, out var el) || el.ValueKind != JsonValueKind.String)
        {
            error = $"'{key}' is required and must be a string.";
            return null;
        }
        var value = el.GetString()!.Trim();
        if (value.Length == 0) { error = $"'{key}' must not be empty."; return null; }
        if (value.Length > maxLength) { error = $"'{key}' must be at most {maxLength} characters."; return null; }
        return value;
    }

    public static int? GetInt(IReadOnlyDictionary<string, JsonElement> input, string key, int min, int max, out string? error)
    {
        error = null;
        if (!input.TryGetValue(key, out var el) || el.ValueKind != JsonValueKind.Number || !el.TryGetInt32(out var value))
        {
            error = $"'{key}' is required and must be an integer.";
            return null;
        }
        if (value < min || value > max) { error = $"'{key}' must be between {min} and {max}."; return null; }
        return value;
    }

    public static bool GetBool(IReadOnlyDictionary<string, JsonElement> input, string key) =>
        input.TryGetValue(key, out var el) && el.ValueKind == JsonValueKind.True;

    /// <summary>Builds an object schema: { type: "object", properties, required }.</summary>
    public static JsonElement Schema(Dictionary<string, object>? properties = null, params string[] required) =>
        JsonSerializer.SerializeToElement(new
        {
            type = "object",
            properties = properties ?? new Dictionary<string, object>(),
            required,
        });
}
