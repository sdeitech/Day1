using Agent.Application.Abstractions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Agent.Infrastructure.Llm;

public sealed class LlmProviderFactory : ILLMProviderFactory
{
    private readonly LlmOptions _options;
    private readonly Dictionary<string, OpenAiCompatibleProvider> _providers;

    public LlmProviderFactory(IOptions<LlmOptions> options, IHttpClientFactory httpClientFactory, ILoggerFactory loggerFactory)
    {
        _options = options.Value;
        _providers = _options.Providers.ToDictionary(
            p => p.Key,
            p => new OpenAiCompatibleProvider(p.Key, p.Value, httpClientFactory, loggerFactory.CreateLogger<OpenAiCompatibleProvider>()),
            StringComparer.OrdinalIgnoreCase);
    }

    public ILLMProvider Get(string? name)
    {
        if (!string.IsNullOrWhiteSpace(name) && _providers.TryGetValue(name, out var named)) return named;
        if (_providers.TryGetValue(_options.DefaultProvider, out var def)) return def;
        return _providers.Values.FirstOrDefault(p => p.IsConfigured)
               ?? _providers.Values.FirstOrDefault()
               ?? throw new InvalidOperationException("No LLM providers are defined in configuration (Llm:Providers).");
    }

    public IReadOnlyList<ILLMProvider> GetFallbacks(string primary)
    {
        var names = _options.FallbackProviders.Count > 0 ? _options.FallbackProviders : [_options.DefaultProvider];
        return [.. names.Where(n => !string.Equals(n, primary, StringComparison.OrdinalIgnoreCase))
            .Select(n => _providers.GetValueOrDefault(n)).Where(p => p is not null)!];
    }

    public ILLMProvider? GetEmbeddingProvider() =>
        !string.IsNullOrWhiteSpace(_options.EmbeddingProvider) && _providers.TryGetValue(_options.EmbeddingProvider, out var p) && p.SupportsEmbeddings ? p : null;

    public IReadOnlyList<LlmProviderInfo> List() =>
        [.. _providers.Values.Select(p => new LlmProviderInfo(p.Name, p.DefaultModel, p.BaseUrl, p.IsConfigured))];
}
