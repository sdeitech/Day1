using Platform.Domain.Common;
using Platform.Shared.Primitives;

namespace Platform.Domain.AI;

/// <summary>Audit of one AI or speech operation. Raw clinical text is never written here.</summary>
public sealed class AIProcessingLog : Entity
{
    private AIProcessingLog()
    {
    }

    public AIProcessingLog(WorkflowType workflow, string operation, string inputHash, int inputLength,
        string provider, string model, string promptVersion, bool isMock)
    {
        Workflow = workflow;
        Operation = operation;
        InputHash = inputHash;
        InputLength = inputLength;
        Provider = provider;
        Model = model;
        PromptVersion = promptVersion;
        IsMock = isMock;
        CreatedAtUtc = DateTime.UtcNow;
    }

    public WorkflowType Workflow { get; private set; }
    public string Operation { get; private set; } = string.Empty;
    public string InputHash { get; private set; } = string.Empty;
    public int InputLength { get; private set; }
    public string Provider { get; private set; } = string.Empty;
    public string Model { get; private set; } = string.Empty;
    public string PromptVersion { get; private set; } = string.Empty;
    public bool IsMock { get; private set; }
    public bool Succeeded { get; private set; }
    public int DurationMs { get; private set; }
    public int? PromptTokens { get; private set; }
    public int? CompletionTokens { get; private set; }
    public decimal? CostUsd { get; private set; }
    public string? ErrorCode { get; private set; }
    public string? ErrorMessage { get; private set; }
    public string? CorrelationId { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }
    public ICollection<AIExtractionFieldResult> FieldResults { get; private set; } = new List<AIExtractionFieldResult>();

    public void Complete(int durationMs, int? promptTokens, int? completionTokens, decimal? costUsd,
        string? correlationId)
    {
        Succeeded = true;
        DurationMs = durationMs;
        PromptTokens = promptTokens;
        CompletionTokens = completionTokens;
        CostUsd = costUsd;
        CorrelationId = correlationId;
    }

    public void Fail(string errorCode, string errorMessage, int durationMs, string? correlationId)
    {
        Succeeded = false;
        ErrorCode = errorCode;
        ErrorMessage = errorMessage.Length > 500 ? errorMessage[..500] : errorMessage;
        DurationMs = durationMs;
        CorrelationId = correlationId;
    }
}

public sealed class AIExtractionFieldResult : Entity
{
    private AIExtractionFieldResult()
    {
    }

    public AIExtractionFieldResult(Guid processingLogId, string fieldPath, string? value, double confidence,
        string? evidence, ExtractionStatus status)
    {
        ProcessingLogId = processingLogId;
        FieldPath = Guard.NotBlank(fieldPath, nameof(fieldPath));
        Value = value;
        Confidence = Math.Clamp(confidence, 0, 1);
        Evidence = evidence;
        Status = status;
    }

    public Guid ProcessingLogId { get; private set; }
    public string FieldPath { get; private set; } = string.Empty;
    public string? Value { get; private set; }
    public double Confidence { get; private set; }
    public string? Evidence { get; private set; }
    public ExtractionStatus Status { get; private set; }
    public AIProcessingLog ProcessingLog { get; private set; } = null!;
}

/// <summary>Token and cost accounting per provider call. Cost is null when the provider gives no pricing data.</summary>
public sealed class AIUsageLog : Entity
{
    private AIUsageLog()
    {
    }

    public AIUsageLog(string provider, string model, string operation, int? promptTokens, int? completionTokens,
        decimal? costUsd, int latencyMs, bool success)
    {
        Provider = provider;
        Model = model;
        Operation = operation;
        PromptTokens = promptTokens;
        CompletionTokens = completionTokens;
        CostUsd = costUsd;
        LatencyMs = latencyMs;
        Success = success;
        CreatedAtUtc = DateTime.UtcNow;
    }

    public string Provider { get; private set; } = string.Empty;
    public string Model { get; private set; } = string.Empty;
    public string Operation { get; private set; } = string.Empty;
    public int? PromptTokens { get; private set; }
    public int? CompletionTokens { get; private set; }
    public decimal? CostUsd { get; private set; }
    public int LatencyMs { get; private set; }
    public bool Success { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }
}

/// <summary>Versioned prompt metadata. Prompt bodies are embedded resources in Platform.AI, never user editable.</summary>
public sealed class PromptVersion : Entity
{
    private PromptVersion()
    {
    }

    public PromptVersion(WorkflowType workflow, string name, string version, string checksum, bool isActive)
    {
        Workflow = workflow;
        Name = Guard.NotBlank(name, nameof(name));
        Version = Guard.NotBlank(version, nameof(version));
        Checksum = Guard.NotBlank(checksum, nameof(checksum));
        IsActive = isActive;
        CreatedAtUtc = DateTime.UtcNow;
    }

    public WorkflowType Workflow { get; private set; }
    public string Name { get; private set; } = string.Empty;
    public string Version { get; private set; } = string.Empty;
    public string Checksum { get; private set; } = string.Empty;
    public bool IsActive { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }
}

/// <summary>
/// Non-secret provider metadata. API keys are read from environment/secret storage only and are
/// deliberately not persisted in the database.
/// </summary>
public sealed class AIProviderConfiguration : Entity
{
    private AIProviderConfiguration()
    {
    }

    public AIProviderConfiguration(string capability, AIProviderKind provider, string model, string? baseUrl,
        bool isConfigured, string? secretReference)
    {
        Capability = Guard.NotBlank(capability, nameof(capability));
        Provider = provider;
        Model = model;
        BaseUrl = baseUrl;
        IsConfigured = isConfigured;
        SecretReference = secretReference;
        UpdatedAtUtc = DateTime.UtcNow;
    }

    public string Capability { get; private set; } = string.Empty;
    public AIProviderKind Provider { get; private set; }
    public string Model { get; private set; } = string.Empty;
    public string? BaseUrl { get; private set; }
    public bool IsConfigured { get; private set; }
    public string? SecretReference { get; private set; }
    public DateTime UpdatedAtUtc { get; private set; }
}
