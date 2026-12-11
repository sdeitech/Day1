namespace Agent.Infrastructure.Llm;

/// <summary>
/// LLM configuration. API keys are never stored in appsettings: use .NET User Secrets locally
/// (<c>dotnet user-secrets set "Llm:Providers:Gemini:ApiKey" "..."</c>), environment variables
/// (<c>Llm__Providers__Gemini__ApiKey</c>) or Azure Key Vault in deployed environments.
/// </summary>
public sealed class LlmOptions
{
    public const string Section = "Llm";

    public string DefaultProvider { get; set; } = "Gemini";
    /// <summary>Providers tried, in order, when the primary fails with a transient error (429/5xx/timeout).</summary>
    public List<string> FallbackProviders { get; set; } = [];
    /// <summary>Provider used for knowledge-base embeddings. Empty = keyword search only.</summary>
    public string? EmbeddingProvider { get; set; }
    public Dictionary<string, LlmProviderOptions> Providers { get; set; } = new(StringComparer.OrdinalIgnoreCase);
}

public sealed class LlmProviderOptions
{
    public bool Enabled { get; set; } = true;
    /// <summary>OpenAI-compatible base URL ending with '/', e.g. https://api.groq.com/openai/v1/.</summary>
    public string BaseUrl { get; set; } = string.Empty;
    public string? ApiKey { get; set; }
    public bool RequiresApiKey { get; set; } = true;
    /// <summary>"Bearer" (OpenAI, Gemini, Groq, OpenRouter, Ollama) or "api-key" (Azure OpenAI).</summary>
    public string AuthScheme { get; set; } = "Bearer";
    public string Model { get; set; } = string.Empty;
    public string? EmbeddingModel { get; set; }
    /// <summary>Other models of the same provider tried, in order, when the current one returns 429.</summary>
    public List<string> FallbackModels { get; set; } = [];
    /// <summary>Send stream_options.include_usage when streaming (not every provider accepts it).</summary>
    public bool StreamUsage { get; set; } = true;
    public int TimeoutSeconds { get; set; } = 60;
    public int MaxRetries { get; set; } = 2;
    /// <summary>Price per 1M tokens for cost analytics (0 for free tiers).</summary>
    public decimal InputCostPerMillion { get; set; }
    public decimal OutputCostPerMillion { get; set; }
    /// <summary>Extra static headers (e.g. OpenRouter's HTTP-Referer / X-Title).</summary>
    public Dictionary<string, string> Headers { get; set; } = [];
    /// <summary>
    /// Gemini 3+: placeholder thought signature sent for tool calls that did not come from the model
    /// (e.g. platform-executed confirmations). Google documents "skip_thought_signature_validator" for this.
    /// </summary>
    public string? MissingThoughtSignature { get; set; }
}
