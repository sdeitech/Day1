using System.Text.Json.Nodes;

namespace Agent.Application.Abstractions;

public static class LlmRoles
{
    public const string System = "system";
    public const string User = "user";
    public const string Assistant = "assistant";
    public const string Tool = "tool";
}

/// <summary>Provider-neutral chat message.</summary>
public sealed record LlmMessage(
    string Role,
    string? Content,
    IReadOnlyList<LlmToolCall>? ToolCalls = null,
    string? ToolCallId = null,
    string? Name = null);

/// <param name="ProviderData">Opaque provider metadata that must be echoed back (e.g. Gemini thought signatures).</param>
public sealed record LlmToolCall(string Id, string Name, string ArgumentsJson, string? ProviderData = null);

public sealed record LlmToolDefinition(string Name, string Description, JsonObject Parameters);

public sealed record LlmRequest(
    string Model,
    IReadOnlyList<LlmMessage> Messages,
    IReadOnlyList<LlmToolDefinition> Tools,
    double Temperature,
    int? MaxOutputTokens = null);

public sealed record LlmUsage(int PromptTokens, int CompletionTokens)
{
    public static readonly LlmUsage Zero = new(0, 0);
    public int Total => PromptTokens + CompletionTokens;
    public LlmUsage Add(LlmUsage other) => new(PromptTokens + other.PromptTokens, CompletionTokens + other.CompletionTokens);
}

public sealed record LlmResponse(string? Content, IReadOnlyList<LlmToolCall> ToolCalls, LlmUsage Usage, string? FinishReason);

public sealed record LlmProviderInfo(string Name, string Model, string BaseUrl, bool Configured);

/// <summary>Raised for provider failures. <see cref="IsTransient"/> allows fallback to another provider.</summary>
public sealed class LlmProviderException(string provider, string message, bool isTransient, int? statusCode = null, Exception? inner = null)
    : Exception(message, inner)
{
    public string Provider { get; } = provider;
    public bool IsTransient { get; } = isTransient;
    public int? StatusCode { get; } = statusCode;
}

/// <summary>Abstraction over any chat-completion capable LLM (OpenAI, Azure OpenAI, Gemini, Groq, Ollama…).</summary>
public interface ILLMProvider
{
    string Name { get; }
    string DefaultModel { get; }
    bool IsConfigured { get; }
    bool SupportsEmbeddings { get; }

    Task<LlmResponse> CompleteAsync(LlmRequest request, CancellationToken ct);

    /// <summary>Streams the response. Text deltas are pushed to <paramref name="onTextDelta"/>; tool calls are aggregated.</summary>
    Task<LlmResponse> StreamAsync(LlmRequest request, Func<string, Task> onTextDelta, CancellationToken ct);

    Task<IReadOnlyList<float[]>> EmbedAsync(IReadOnlyList<string> inputs, CancellationToken ct);

    decimal EstimateCost(LlmUsage usage);
}

public interface ILLMProviderFactory
{
    /// <summary>Returns the named provider, or the default provider when <paramref name="name"/> is empty.</summary>
    ILLMProvider Get(string? name);

    /// <summary>Ordered providers to try when <paramref name="primary"/> fails with a transient error.</summary>
    IReadOnlyList<ILLMProvider> GetFallbacks(string primary);

    ILLMProvider? GetEmbeddingProvider();

    IReadOnlyList<LlmProviderInfo> List();
}
