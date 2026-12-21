using System.ClientModel;
using System.Text.Json;
using Anthropic;
using Azure.AI.OpenAI;
using Azure.Identity;
using Microsoft.Agents.AI;
using Microsoft.Extensions.AI;
using OllamaSharp;

namespace ExtractionDemo;

/// <summary>Response returned by every extraction endpoint.</summary>
public sealed class ExtractionResponse<T> where T : class
{
    /// <summary>accepted | escalated</summary>
    public string Status { get; set; } = "";
    public string Reason { get; set; } = "";
    public DateOnly ReferenceDate { get; set; }
    public T? Data { get; set; }
    /// <summary>Flat view of every field: path, status, value, span (start-end) and source text.</summary>
    public List<FieldRow> Fields { get; set; } = new();
    public List<string> Warnings { get; set; } = new();
    public List<string> Errors { get; set; } = new();
    /// <summary>Every attempt of the delegation loop (extractor / validator / reviewer).</summary>
    public List<AttemptLog> History { get; set; } = new();
    public string Transcript { get; set; } = "";
    public string? SavedFile { get; set; }
}

/// <summary>Runs the Extractor ⇄ Validator ⇄ Reviewer loop using Microsoft Agent Framework + Claude.</summary>
public sealed class ExtractionService
{
    readonly IConfiguration _cfg;
    readonly ILogger<ExtractionService> _log;
    readonly string _root;
    readonly Lazy<AnthropicClient> _claude;
    readonly Lazy<AzureOpenAIClient> _azure;   // only for Whisper speech-to-text
    PlaybookFile _playbook;

    static readonly JsonSerializerOptions SaveJson = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    public ExtractionService(IConfiguration cfg, IHostEnvironment env, ILogger<ExtractionService> log)
    {
        _cfg = cfg; _log = log; _root = env.ContentRootPath;
        _playbook = PlaybookFile.Load(PlaybookPath);
        _claude = new(() =>
        {
            var key = Cfg("ANTHROPIC_API_KEY")
                ?? throw new InvalidOperationException("Set ANTHROPIC_API_KEY (environment variable or appsettings.json)");
            return new AnthropicClient { ApiKey = key };
        });
        _azure = new(() =>
        {
            var endpoint = Cfg("AZURE_OPENAI_ENDPOINT")
                ?? throw new InvalidOperationException("Audio needs Whisper: set AZURE_OPENAI_ENDPOINT and AZURE_OPENAI_WHISPER_DEPLOYMENT (Claude does not do speech-to-text)");
            var key = Cfg("AZURE_OPENAI_KEY");
            return string.IsNullOrEmpty(key)
                ? new AzureOpenAIClient(new Uri(endpoint), new DefaultAzureCredential())
                : new AzureOpenAIClient(new Uri(endpoint), new ApiKeyCredential(key));
        });
    }

    string? Cfg(string key) => string.IsNullOrWhiteSpace(_cfg[key]) || _cfg[key]!.Contains('<') ? null : _cfg[key];

    // ── Playbook ──
    public string PlaybookPath => Cfg("PLAYBOOK_PATH") ?? Path.Combine(_root, "playbook.json");
    public PlaybookFile Playbook => _playbook;
    public void ReloadPlaybook() => _playbook = PlaybookFile.Load(PlaybookPath);

    public void SaveRules(string mode, List<Rule> rules)
    {
        _playbook.Get(mode).Rules = rules;
        File.WriteAllText(PlaybookPath, JsonSerializer.Serialize(_playbook, SaveJson));
        ReloadPlaybook();
    }

    // ── Samples ──
    public string SamplePath(string mode) =>
        Path.Combine(_root, "Samples", mode == "clinical" ? "consultation.txt" : "quote-email.txt");

    // ── Speech to text ──
    public async Task<string> TranscribeAsync(Stream audio, string fileName, CancellationToken ct)
    {
        var whisper = Cfg("AZURE_OPENAI_WHISPER_DEPLOYMENT") ?? "whisper";
        _log.LogInformation("Transcribing {File} with {Deployment}", fileName, whisper);
        var result = await _azure.Value.GetAudioClient(whisper).TranscribeAudioAsync(audio, fileName, cancellationToken: ct);
        return result.Value.Text;
    }

    // ── Extraction (delegation loop) ──
    public async Task<ExtractionResponse<T>> ExtractAsync<T>(string mode, string? text, DateOnly? referenceDate, CancellationToken ct)
        where T : class
    {
        var transcript = string.IsNullOrWhiteSpace(text) ? await File.ReadAllTextAsync(SamplePath(mode), ct) : text;
        var refDate = referenceDate ?? DateOnly.FromDateTime(DateTime.Today);
        var playbook = _playbook.Get(mode);

        var provider = (Cfg("LLM_PROVIDER") ?? "ollama").ToLowerInvariant();
        var (model, reviewerModel) = provider == "claude"
            ? (Cfg("CLAUDE_MODEL") ?? "claude-sonnet-5-5", Cfg("CLAUDE_REVIEWER_MODEL"))
            : (Cfg("OLLAMA_MODEL") ?? "qwen3.5:4b", Cfg("OLLAMA_REVIEWER_MODEL"));
        reviewerModel ??= model;
        _log.LogInformation("Provider {Provider}: extractor {Model}, reviewer {Reviewer}", provider, model, reviewerModel);
        var runOptions = CreateRunOptions(provider);
        bool noThink = provider == "ollama";   // small local models: no long reasoning, answer directly

        // Extractor agent
        AIAgent extractor = new ChatClientAgent(
            CreateChatClient(provider, model),
            name: playbook.AgentName,
            instructions: _playbook.BuildInstructions(playbook));

        // Reviewer agent (can be a different model)
        AIAgent reviewer = new ChatClientAgent(
            CreateChatClient(provider, reviewerModel),
            name: playbook.Loop.ReviewerName,
            instructions: string.Join("\n", playbook.Loop.ReviewerInstructions));

        var loop = new DelegationLoop<T>(
            extract: prompt => RunJsonAsync<T>(extractor, "Extractor", prompt, runOptions, noThink, ct),
            review:  prompt => RunJsonAsync<ReviewResult>(reviewer, "Reviewer", prompt, runOptions, noThink, ct),
            playbook, transcript, refDate,
            log: msg => _log.LogInformation("[{Mode}] {Message}", mode, msg.Trim()));

        var outcome = await loop.RunAsync();

        var response = new ExtractionResponse<T>
        {
            Status = outcome.Accepted ? "accepted" : "escalated",
            Reason = outcome.Reason,
            ReferenceDate = refDate,
            Data = outcome.Data,
            Fields = outcome.Rows,
            Warnings = outcome.Warnings,
            Errors = outcome.Errors,
            History = outcome.History,
            Transcript = transcript
        };
        response.SavedFile = Save(mode, response.Status, response);
        return response;
    }

    // ── Provider switch: any IChatClient works with ChatClientAgent ──
    IChatClient CreateChatClient(string provider, string model) => provider switch
    {
        // Claude API (needs ANTHROPIC_API_KEY)
        "claude" => _claude.Value.AsIChatClient(model),

        // Ollama: local app at http://localhost:11434 (no key needed).
        // After `ollama signin`, ":cloud" / "-cloud" models also work through this same local URL.
        "ollama" => new OllamaApiClient(
            new HttpClient
            {
                BaseAddress = new Uri(Cfg("OLLAMA_HOST") ?? "http://localhost:11434"),
                // local models on CPU can be slow; change with OLLAMA_TIMEOUT_MINUTES
                Timeout = TimeSpan.FromMinutes(int.TryParse(Cfg("OLLAMA_TIMEOUT_MINUTES"), out var m) ? m : 10)
            },
            model),

        _ => throw new InvalidOperationException($"Unknown LLM_PROVIDER '{provider}' (use ollama or claude)")
    };

    // ── Typed JSON from the model ──
    // The JSON schema is generated from the C# type and put in the prompt. Claude's reply is parsed
    // into T. Anything that does not parse throws JsonException → the loop treats it as malformed
    // and sends it back (fail closed). The Validator then checks the content.
    static readonly JsonSerializerOptions ModelJson = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        AllowTrailingCommas = true,
        ReadCommentHandling = JsonCommentHandling.Skip
    };

    ChatClientAgentRunOptions CreateRunOptions(string provider)
    {
        var chat = new ChatOptions { MaxOutputTokens = 16000 };
        if (provider == "ollama")
        {
            // Local models: bigger context window so the transcript + schema are not cut off,
            // no "thinking" (very slow on CPU), capped output, low temperature for consistent extraction.
            int ctx = int.TryParse(Cfg("OLLAMA_CONTEXT_LENGTH"), out var c) ? c : 16384;
            chat.MaxOutputTokens = 4096;
            chat.Temperature = 0.1f;
            chat.AdditionalProperties = new() { ["num_ctx"] = ctx, ["think"] = false };
        }
        return new ChatClientAgentRunOptions(chat);
    }

    async Task<T?> RunJsonAsync<T>(AIAgent agent, string role, string prompt, ChatClientAgentRunOptions runOptions,
                                   bool noThink, CancellationToken ct)
    {
        var schema = AIJsonUtilities.CreateJsonSchema(typeof(T), serializerOptions: ModelJson);
        var fullPrompt = $"""
            {prompt}

            Return ONLY one JSON object - no markdown fences, no explanation - that matches this JSON schema:
            {schema.GetRawText()}
            """;
        if (noThink) fullPrompt += "\n/no_think";   // Qwen soft switch: skip reasoning

        var sw = System.Diagnostics.Stopwatch.StartNew();
        _log.LogInformation("  {Role}: calling model...", role);
        var response = await agent.RunAsync(fullPrompt, options: runOptions, cancellationToken: ct);
        var text = response.Text ?? "";
        _log.LogInformation("  {Role}: answered in {Seconds:0.0}s ({Chars} chars)", role, sw.Elapsed.TotalSeconds, text.Length);

        // Qwen and other thinking models may include <think>...</think> before the answer
        text = System.Text.RegularExpressions.Regex.Replace(text, @"<think>[\s\S]*?</think>", "");

        int start = text.IndexOf('{'), end = text.LastIndexOf('}');
        if (start < 0 || end <= start) throw new JsonException("Reply contained no JSON object");

        return JsonSerializer.Deserialize<T>(text[start..(end + 1)], ModelJson);
    }

    string Save(string mode, string status, object payload)
    {
        var dir = Path.Combine(_root, "output");
        Directory.CreateDirectory(dir);
        var file = Path.Combine(dir, $"{mode}-{status}-{DateTime.Now:yyyyMMdd-HHmmss-fff}.json");
        File.WriteAllText(file, JsonSerializer.Serialize(payload, SaveJson));
        return Path.GetRelativePath(_root, file);
    }
}
