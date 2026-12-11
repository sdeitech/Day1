namespace SimpleAgent.Agent;

/// <summary>
/// Settings bound from the "Agent" section of appsettings.json.
/// </summary>
public sealed class AgentOptions
{
    public const string SectionName = "Agent";

    /// <summary>Which LLM provider to use: "Gemini", "Sarvam" or "OpenAI".</summary>
    public string Provider { get; set; } = "Gemini";

    /// <summary>Model id. Empty = the provider's default (see <see cref="ChatClientFactory"/>).</summary>
    public string? Model { get; set; }

    /// <summary>
    /// Model to try when the main one is overloaded or failing (HTTP 500/502/503/504).
    /// Empty = the provider's default fallback; "none" = no fallback.
    /// </summary>
    public string? FallbackModel { get; set; }

    /// <summary>How many times the SDK retries 429/5xx responses (with backoff) before giving up.</summary>
    public int MaxRetries { get; set; } = 3;

    /// <summary>API base URL override. Empty = the provider's default.</summary>
    public string? Endpoint { get; set; }

    /// <summary>Max output tokens per model call (reasoning models count their thinking here too).</summary>
    public int MaxTokens { get; set; } = 4096;

    /// <summary>Guardrail: max model calls (tool-loop iterations) per user message.</summary>
    public int MaxToolIterations { get; set; } = 5;

    /// <summary>Guardrail: max messages kept in one conversation before the user must start a new chat.</summary>
    public int MaxConversationMessages { get; set; } = 60;

    /// <summary>Guardrail: max characters in a single user message.</summary>
    public int MaxInputLength { get; set; } = 2000;
}
