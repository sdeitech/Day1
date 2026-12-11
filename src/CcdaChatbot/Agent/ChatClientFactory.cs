using Anthropic;
using Microsoft.Extensions.AI;
using OllamaSharp;
using OllamaSharp.Models;
using BetaMessages = Anthropic.Models.Beta.Messages;

namespace CcdaChatbot.Agent;

/// <summary>Which model answers, as chosen by the "AI" section of appsettings.json.</summary>
public sealed record AiProviderInfo(string Provider, string Model, string Endpoint);

/// <summary>
/// Builds the <see cref="IChatClient"/> the agent talks to. Both providers sit behind the same
/// Microsoft.Extensions.AI interface, so the agent, its tools and the tool-calling loop are
/// identical whichever one "AI:Provider" picks.
/// </summary>
public static class ChatClientFactory
{
    public const int MaxToolRoundsPerQuestion = 8;

    public static (IChatClient Client, AiProviderInfo Info) Create(IConfiguration config)
    {
        var ai = config.GetSection("AI");
        var provider = (ai["Provider"] ?? "Ollama").Trim();

        var (inner, info, configureOptions) = provider.ToLowerInvariant() switch
        {
            "claude" or "anthropic" => CreateClaude(ai.GetSection("Claude")),
            "gemini" or "google" => CreateGemini(ai.GetSection("Gemini")),
            "ollama" => CreateOllama(ai.GetSection("Ollama")),
            _ => throw new InvalidOperationException($"AI:Provider is \"{provider}\". Use \"Gemini\", \"Ollama\" or \"Claude\"."),
        };

        var builder = new ChatClientBuilder(inner);
        if (configureOptions is not null) builder.ConfigureOptions(configureOptions);

        // FunctionInvokingChatClient is the agent loop: when the model asks for a tool it runs
        // it, sends the result back and asks again, until the model answers in text.
        var client = builder
            .UseFunctionInvocation(configure: loop => loop.MaximumIterationsPerRequest = MaxToolRoundsPerQuestion)
            .Build();

        return (client, info);
    }

    private static (IChatClient, AiProviderInfo, Action<ChatOptions>?) CreateClaude(IConfigurationSection claude)
    {
        var model = claude["Model"] is { Length: > 0 } m ? m : "claude-opus-5-5";
        var maxTokens = int.TryParse(claude["MaxOutputTokens"], out var t) ? t : 16000;

        // No key in config means the SDK finds credentials itself: ANTHROPIC_API_KEY, or the
        // profile that `ant auth login` saves. Never put a key in appsettings.json.
        IAnthropicClient anthropic = claude["ApiKey"] is { Length: > 0 } key
            ? new AnthropicClient { ApiKey = key }
            : new AnthropicClient();
        // BaseUrl is only for pointing the app at a test double; real use leaves it unset.
        if (claude["BaseUrl"] is { Length: > 0 } baseUrl) anthropic = anthropic.WithOptions(o => o with { BaseUrl = baseUrl });

        IChatClient chat = anthropic.Beta.AsIChatClient(model, maxTokens);

        // If a safety check declines the request, let the API retry it on its default
        // fallback model inside the same call instead of failing. The chat client fills in
        // the messages, tools and the rest of the request around these settings.
        Action<ChatOptions> addFallback = options => options.RawRepresentationFactory = _ => new BetaMessages.MessageCreateParams
        {
            Model = model,
            MaxTokens = maxTokens,
            Messages = [],
            Betas = ["server-side-fallback-2026-07-01"],
            Fallbacks = new BetaMessages.Default(),
        };

        return (chat, new AiProviderInfo("Claude", model, anthropic.BaseUrl.ToString()), addFallback);
    }

    private static (IChatClient, AiProviderInfo, Action<ChatOptions>?) CreateGemini(IConfigurationSection gemini)
    {
        // Google retires model names for new keys over time; when a call fails with
        // "no longer available", put the model Google names in AI:Gemini:Model.
        var model = gemini["Model"] is { Length: > 0 } m ? m : "gemini-3.5-flash-lite";

        // The key comes from user secrets (AI:Gemini:ApiKey), never appsettings.json. With no key
        // there, the SDK falls back to the GOOGLE_API_KEY / GEMINI_API_KEY environment variable.
        var key = gemini["ApiKey"] is { Length: > 0 } k ? k : null;
        var baseUrl = gemini["BaseUrl"] is { Length: > 0 } b ? b : null; // only for tests
        var info = new AiProviderInfo("Gemini", model, baseUrl ?? "https://generativelanguage.googleapis.com");

        var envKey = Environment.GetEnvironmentVariable("GEMINI_API_KEY") ?? Environment.GetEnvironmentVariable("GOOGLE_API_KEY");
        if (key is null && string.IsNullOrWhiteSpace(envKey))
        {
            // Google's client throws on construction without a key, which would stop the whole
            // app from starting. Start anyway and explain on the first question instead.
            return (new NotConfiguredChatClient("No Gemini API key is set."), info, null);
        }

        var client = new Google.GenAI.Client(
            apiKey: key,
            httpOptions: baseUrl is null ? null : new Google.GenAI.Types.HttpOptions { BaseUrl = baseUrl });

        IChatClient chat = client.AsIChatClient(model);
        return (chat, info, null);
    }

    private static (IChatClient, AiProviderInfo, Action<ChatOptions>?) CreateOllama(IConfigurationSection ollama)
    {
        var endpoint = ollama["Endpoint"] is { Length: > 0 } e ? e : "http://localhost:11434";
        var model = ollama["Model"] is { Length: > 0 } m ? m : "llama3.2:3b";
        var contextLength = int.TryParse(ollama["ContextLength"], out var c) ? c : 8192;
        var timeout = TimeSpan.FromMinutes(double.TryParse(ollama["TimeoutMinutes"], out var t) ? t : 10);

        // A model running on a laptop CPU can take minutes per step, well past HttpClient's 100 s default.
        var http = new HttpClient { BaseAddress = new Uri(endpoint), Timeout = timeout };
        IChatClient chat = new OllamaApiClient(http, model);

        // Ollama's default context window is small. Once the prompt, the tool definitions and a
        // few sections outgrow it, Ollama silently drops the oldest text, system prompt first.
        Action<ChatOptions> setContext = options => options.AddOllamaOption(OllamaOption.NumCtx, contextLength);

        return (chat, new AiProviderInfo("Ollama", model, endpoint), setContext);
    }
}
