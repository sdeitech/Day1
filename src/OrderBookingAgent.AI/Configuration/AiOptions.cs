namespace OrderBookingAgent.AI.Configuration;

/// <summary>
/// AI provider configuration (section "AI"). Secrets (API keys) must come from .NET User Secrets or environment
/// variables (e.g. AI__OpenAI__ApiKey) and are never logged.
/// </summary>
public sealed class AiOptions
{
    public const string SectionName = "AI";

    /// <summary>"Mock", "OpenAI" or "AzureOpenAI".</summary>
    public string Provider { get; set; } = AiProviders.Mock;

    /// <summary>
    /// When the selected live provider has no credentials, fall back to the clearly-labelled mock provider instead of
    /// failing at startup. Responses then report <c>isMock = true</c>.
    /// </summary>
    public bool AllowMockFallback { get; set; } = true;

    public OpenAiProviderOptions OpenAI { get; set; } = new();
    public AzureOpenAiProviderOptions AzureOpenAI { get; set; } = new();
    public AgentBehaviorOptions Agent { get; set; } = new();
}

public static class AiProviders
{
    public const string Mock = "Mock";
    public const string OpenAI = "OpenAI";
    public const string AzureOpenAI = "AzureOpenAI";
}

public sealed class OpenAiProviderOptions
{
    public string? ApiKey { get; set; }
    public string Model { get; set; } = "gpt-4.1-mini";

    /// <summary>Optional custom endpoint (OpenAI-compatible gateway). Leave empty for api.openai.com.</summary>
    public string? Endpoint { get; set; }
}

public sealed class AzureOpenAiProviderOptions
{
    /// <summary>e.g. https://my-resource.openai.azure.com/ — the v1 API path is appended automatically.</summary>
    public string? Endpoint { get; set; }
    public string? ApiKey { get; set; }
    public string? Deployment { get; set; }
}

public sealed class AgentBehaviorOptions
{
    /// <summary>Maximum LLM round-trips that may request tools within one customer turn.</summary>
    public int MaxToolIterations { get; set; } = 8;

    /// <summary>Hard cap on individual tool executions within one customer turn.</summary>
    public int MaxToolCallsPerTurn { get; set; } = 20;

    public int TimeoutSeconds { get; set; } = 60;
    public int MaxHistoryTurns { get; set; } = 12;
    public int MaxMessageLength { get; set; } = 2000;
    public float Temperature { get; set; } = 0.2f;
}
