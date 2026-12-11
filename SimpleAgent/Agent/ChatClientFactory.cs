using System.ClientModel;
using System.ClientModel.Primitives;
using Microsoft.Extensions.AI;
using OpenAI;

namespace SimpleAgent.Agent;

/// <summary>Thrown when no API key is configured for the selected provider.</summary>
public sealed class AgentNotConfiguredException(string message) : Exception(message);

/// <summary>
/// Builds the <see cref="IChatClient"/> for the configured provider. The rest of the agent only
/// sees IChatClient (Microsoft.Extensions.AI), so switching provider is a config change.
///
/// Gemini, Sarvam and OpenAI all speak the OpenAI Chat Completions protocol, so all three use the
/// official OpenAI SDK; Gemini and Sarvam just get a different base URL and key.
/// </summary>
public static class ChatClientFactory
{
    public sealed record ProviderPreset(string Name, string DefaultModel, string? DefaultEndpoint, string KeyEnvVar, string? DefaultFallbackModel = null);

    /// <summary>
    /// Google Gemini through its OpenAI-compatible endpoint (key from Google AI Studio).
    /// Falls back to the lighter Flash-Lite model when Flash is overloaded (503), which is common on the free tier.
    /// </summary>
    public static readonly ProviderPreset Gemini = new("Gemini", "gemini-3.8-flash", "https://generativelanguage.googleapis.com/v1beta/openai/", "GEMINI_API_KEY", "gemini-3.5-flash-lite");
    public static readonly ProviderPreset Sarvam = new("Sarvam", "sarvam-105b", "https://api.sarvam.ai/v2", "SARVAM_API_KEY");
    public static readonly ProviderPreset OpenAI = new("OpenAI", "gpt-5-mini", null, "OPENAI_API_KEY");

    public static ProviderPreset Resolve(string? provider) => provider?.Trim().ToLowerInvariant() switch
    {
        "gemini" or "google" or null or "" => Gemini,
        "sarvam" or "sarvamai" => Sarvam,
        "openai" => OpenAI,
        _ => throw new InvalidOperationException($"Unknown Agent:Provider '{provider}'. Use 'Gemini', 'Sarvam' or 'OpenAI'."),
    };

    /// <param name="apiKey">Key for the provider; null/empty yields a client that reports "not configured".</param>
    /// <param name="httpClient">Optional transport (tests inject a fake one here).</param>
    /// <param name="maxRetries">Retries on 429/5xx (SDK backs off between attempts); null = options.MaxRetries.</param>
    public static IChatClient Create(AgentOptions options, string? apiKey, HttpClient? httpClient = null, int? maxRetries = null, ILogger? logger = null)
    {
        var preset = Resolve(options.Provider);
        var model = string.IsNullOrWhiteSpace(options.Model) ? preset.DefaultModel : options.Model;
        var endpoint = string.IsNullOrWhiteSpace(options.Endpoint) ? preset.DefaultEndpoint : options.Endpoint;
        var fallbackModel = options.FallbackModel?.Trim() switch
        {
            null or "" => preset.DefaultFallbackModel,
            var m when m.Equals("none", StringComparison.OrdinalIgnoreCase) => null,
            var m => m,
        };

        if (string.IsNullOrWhiteSpace(apiKey))
            return new UnconfiguredChatClient(
                $"The agent isn't connected to {preset.Name} yet (no API key). Set {preset.KeyEnvVar} and restart.");

        var clientOptions = new OpenAIClientOptions { RetryPolicy = new ClientRetryPolicy(maxRetries ?? options.MaxRetries) };
        if (endpoint is not null) clientOptions.Endpoint = new Uri(endpoint);
        if (httpClient is not null) clientOptions.Transport = new HttpClientPipelineTransport(httpClient);
        // Keeps Gemini's tool-call thought signatures (and any other provider extras) round-tripping.
        clientOptions.AddPolicy(new ToolCallExtrasPolicy(), PipelinePosition.PerCall);

        IChatClient Build(string m) => new OpenAI.Chat.ChatClient(m, new ApiKeyCredential(apiKey), clientOptions).AsIChatClient();

        var primary = Build(model);
        return fallbackModel is null || fallbackModel == model
            ? primary
            : new FallbackChatClient(primary, Build(fallbackModel), fallbackModel, logger);
    }

    /// <summary>
    /// Sends the request to the main model; if the provider is overloaded or failing (500/502/503/504),
    /// or the main model's quota is used up (429; e.g. Gemini's free tier allows about 20 requests a day
    /// per model, and each model has its own quota), sends the same request to the fallback model.
    ///
    /// After a failure the fallback stays in use for <see cref="Cooldown"/>. That avoids paying the
    /// retry delay on every message while the main model is down, and keeps a whole tool-call exchange
    /// on one model (Gemini thought signatures are tied to the model that produced them).
    /// </summary>
    internal sealed class FallbackChatClient(IChatClient primary, IChatClient fallback, string fallbackModel, ILogger? logger, TimeProvider? clock = null) : IChatClient
    {
        public static readonly TimeSpan Cooldown = TimeSpan.FromMinutes(5);
        private readonly TimeProvider _clock = clock ?? TimeProvider.System;
        private DateTimeOffset _useFallbackUntil = DateTimeOffset.MinValue;

        public async Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default)
        {
            var list = messages as IList<ChatMessage> ?? messages.ToList();
            if (_clock.GetUtcNow() < _useFallbackUntil)
                return await fallback.GetResponseAsync(list, options, cancellationToken);

            try
            {
                return await primary.GetResponseAsync(list, options, cancellationToken);
            }
            catch (ClientResultException ex) when (ex.Status is 429 or 500 or 502 or 503 or 504)
            {
                _useFallbackUntil = _clock.GetUtcNow() + Cooldown;
                logger?.LogWarning("Main model failed with {Status}; using fallback model {Model} for the next {Minutes} min",
                    ex.Status, fallbackModel, Cooldown.TotalMinutes);
                return await fallback.GetResponseAsync(list, options, cancellationToken);
            }
        }

        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default) =>
            primary.GetStreamingResponseAsync(messages, options, cancellationToken);

        public object? GetService(Type serviceType, object? serviceKey = null) => primary.GetService(serviceType, serviceKey);

        public void Dispose()
        {
            primary.Dispose();
            fallback.Dispose();
        }
    }

    /// <summary>Reads the key from config (Agent:ApiKey) or the provider's environment variable.</summary>
    public static string? ReadApiKey(IConfiguration configuration, AgentOptions options)
    {
        var preset = Resolve(options.Provider);
        return configuration["Agent:ApiKey"] is { Length: > 0 } fromConfig
            ? fromConfig
            : configuration[preset.KeyEnvVar];   // env vars are part of IConfiguration
    }

    /// <summary>Lets the app run (and show a helpful message) before a key is set.</summary>
    private sealed class UnconfiguredChatClient(string message) : IChatClient
    {
        public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default) =>
            throw new AgentNotConfiguredException(message);

        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default) =>
            throw new AgentNotConfiguredException(message);

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose() { }
    }
}
