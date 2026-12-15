using Platform.Domain.Common;

namespace Platform.Application.Abstractions.AI;

public sealed record PromptTemplate(
    WorkflowType Workflow,
    string Name,
    string Version,
    string SystemPrompt,
    string UserTemplate,
    string SchemaName,
    string SchemaJson,
    string Checksum);

public sealed record LLMRequest(
    string SystemPrompt,
    string UserPrompt,
    string JsonSchema,
    string SchemaName,
    double Temperature,
    int MaxTokens);

public sealed record LLMCompletion(
    string Json,
    string Provider,
    string Model,
    bool IsMock,
    int? PromptTokens,
    int? CompletionTokens,
    decimal? CostUsd,
    int LatencyMs);

public interface ILLMProvider
{
    string ProviderName { get; }
    string ModelName { get; }
    bool IsMock { get; }
    bool IsConfigured { get; }
    Task<LLMCompletion> CompleteStructuredAsync(LLMRequest request, CancellationToken cancellationToken);
}

public sealed record SpeechRequest(Stream Audio, string FileName, string ContentType, long LengthBytes);

public sealed record SpeechResult(
    string Transcript,
    string Provider,
    string Model,
    bool IsMock,
    int LatencyMs,
    IReadOnlyList<string> Warnings);

public interface ISpeechToTextProvider
{
    string ProviderName { get; }
    string ModelName { get; }
    bool IsMock { get; }
    bool IsConfigured { get; }
    Task<SpeechResult> TranscribeAsync(SpeechRequest request, CancellationToken cancellationToken);
}

public sealed record SchemaValidationResult(bool IsValid, IReadOnlyList<string> Errors);

public interface IStructuredOutputValidator
{
    SchemaValidationResult Validate(string json, string schemaName);

    /// <summary>Strips unsafe wrappers (markdown fences, leading prose) only. It never invents values.</summary>
    string SanitizeJson(string rawOutput);
}

public interface IPromptProvider
{
    PromptTemplate Get(WorkflowType workflow);
    IReadOnlyList<PromptTemplate> GetAll();
}

public interface IInputSanitizer
{
    SanitizedInput Sanitize(string input);
}

public sealed record SanitizedInput(string Text, bool PromptInjectionSuspected, IReadOnlyList<string> Warnings);
