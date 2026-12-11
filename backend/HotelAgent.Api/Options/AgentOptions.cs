namespace HotelAgent.Api.Options;

public sealed class AiOptions
{
    public const string SectionName = "Ai";

    /// <summary>
    /// "Auto" (uses Gemini if GeminiApiKey is set, else Groq/OpenAiCompatible if ApiKey is set, else SmartFallback),
    /// "Gemini", "OpenAiCompatible", or "Demo".
    /// </summary>
    public string Provider { get; set; } = "Auto";

    public string? GeminiApiKey { get; set; }
    public string GeminiModel { get; set; } = "gemini-2.5-flash";

    public string? OpenAiCompatibleApiKey { get; set; }
    public string OpenAiCompatibleEndpoint { get; set; } = "https://api.groq.com/openai/v1/chat/completions";
    public string OpenAiCompatibleModel { get; set; } = "llama-3.3-70b-versatile";
}
