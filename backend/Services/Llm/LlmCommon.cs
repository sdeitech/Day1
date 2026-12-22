using Backend.Models;

namespace Backend.Services.Llm;

public class LlmOptions
{
    /// <summary>true = offline rule-based assistant (no API key needed).</summary>
    public bool UseMockLlm { get; set; } = true;
    /// <summary>"Anthropic", "OpenAI" or "Llama" (Meta Llama API, Groq, Together, Ollama... any OpenAI-compatible endpoint).</summary>
    public string Provider { get; set; } = "Anthropic";
    public string ApiKey { get; set; } = "";
    public string Model { get; set; } = "claude-sonnet-5-5";
    /// <summary>Optional override. For OpenAI-style providers include the version path, e.g. https://api.groq.com/openai/v1 or http://localhost:11434/v1 (Ollama).</summary>
    public string BaseUrl { get; set; } = "";

    /// <summary>OpenAI and Llama share the OpenAI chat-completions protocol.</summary>
    public bool UsesOpenAiProtocol => !Provider.Equals("Anthropic", StringComparison.OrdinalIgnoreCase);

    /// <summary>Base URL of the OpenAI-compatible API (without /chat/completions).</summary>
    public string OpenAiBaseUrl => !string.IsNullOrWhiteSpace(BaseUrl) ? BaseUrl.TrimEnd('/')
        : Provider.Equals("Llama", StringComparison.OrdinalIgnoreCase) ? "https://api.llama.com/compat/v1"
        : "https://api.openai.com/v1";
    /// <summary>Optional smaller/faster model used only for the extraction tabs (defaults to Model).</summary>
    public string ExtractionModel { get; set; } = "";
    public string ModelForExtraction => string.IsNullOrWhiteSpace(ExtractionModel) ? Model : ExtractionModel;
    /// <summary>Rules first, LLM only for what the rules cannot handle (much faster on a CPU-only local model).</summary>
    public bool FastMode { get; set; }
    public int MaxToolIterations { get; set; } = 8;
}

public class LlmRun
{
    public required string SystemPrompt { get; init; }
    public required BusinessDomain Domain { get; init; }
    /// <summary>Conversation so far; the last item is the new user message.</summary>
    public required IReadOnlyList<ChatTurn> History { get; init; }
    public required ToolContext Context { get; init; }
    public required ToolExecutor Tools { get; init; }
}

public interface ILlmProvider
{
    string Name { get; }
    Task<string> RunAsync(LlmRun run, CancellationToken ct);
}
