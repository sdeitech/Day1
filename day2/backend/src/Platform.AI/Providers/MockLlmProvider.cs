using System.Diagnostics;
using Platform.Application.Abstractions.AI;
using Platform.Application.Configuration;
using Platform.Application.Abstractions.Persistence;
using Platform.AI.Mock;

namespace Platform.AI.Providers;

/// <summary>
/// Deterministic, explicitly labelled mock LLM. It exercises the same schema, validation and
/// human-review pipeline as a real provider, but it is not a language model.
/// </summary>
public sealed class MockLlmProvider : ILLMProvider
{
    public string ProviderName => "mock-deterministic";
    public string ModelName => "mock-rule-nlp-v1";
    public bool IsMock => true;
    public bool IsConfigured => true;

    public Task<LLMCompletion> CompleteStructuredAsync(LLMRequest request, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var stopwatch = Stopwatch.StartNew();

        var json = request.SchemaName.Contains("clinical", StringComparison.OrdinalIgnoreCase)
            ? MockClinicalExtractor.Extract(request.UserPrompt)
            : MockLogisticsExtractor.Extract(request.UserPrompt);

        stopwatch.Stop();
        var promptTokens = Math.Max(1, request.SystemPrompt.Length + request.UserPrompt.Length) / 4;
        var completionTokens = Math.Max(1, json.Length) / 4;

        return Task.FromResult(new LLMCompletion(json, ProviderName, ModelName, true, promptTokens,
            completionTokens, null, (int)stopwatch.ElapsedMilliseconds));
    }
}
