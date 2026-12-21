using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace AgenticForecast.Api.Llm;

/// <summary>OpenAI-compatible chat message (works with Groq's /chat/completions).</summary>
public sealed class ChatMessage
{
    [JsonPropertyName("role")] public string Role { get; set; } = "";
    [JsonPropertyName("content")] public string? Content { get; set; }
    [JsonPropertyName("tool_calls")] public List<ToolCall>? ToolCalls { get; set; }
    [JsonPropertyName("tool_call_id")] public string? ToolCallId { get; set; }

    public static ChatMessage System(string text) => new() { Role = "system", Content = text };
    public static ChatMessage User(string text) => new() { Role = "user", Content = text };
    public static ChatMessage ToolResult(string toolCallId, string text) =>
        new() { Role = "tool", ToolCallId = toolCallId, Content = text };

    [JsonIgnore] public bool HasToolCalls => ToolCalls is { Count: > 0 };
}

public sealed class ToolCall
{
    [JsonPropertyName("id")] public string Id { get; set; } = "";
    [JsonPropertyName("type")] public string Type { get; set; } = "function";
    [JsonPropertyName("function")] public FunctionCall Function { get; set; } = new();
}

public sealed class FunctionCall
{
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    /// <summary>JSON text, as produced by the model.</summary>
    [JsonPropertyName("arguments")] public string Arguments { get; set; } = "{}";
}

public sealed class ToolDefinition
{
    [JsonPropertyName("type")] public string Type { get; set; } = "function";
    [JsonPropertyName("function")] public FunctionDefinition Function { get; set; } = new();
}

public sealed class FunctionDefinition
{
    [JsonPropertyName("name")] public string Name { get; set; } = "";
    [JsonPropertyName("description")] public string Description { get; set; } = "";
    [JsonPropertyName("parameters")] public JsonNode Parameters { get; set; } = new JsonObject();
}

public sealed record LlmUsage(int PromptTokens, int CompletionTokens);

public sealed record LlmResponse(ChatMessage Message, string? FinishReason, LlmUsage Usage);

public sealed class LlmException(string message, int? statusCode = null) : Exception(message)
{
    public int? StatusCode { get; } = statusCode;
}
