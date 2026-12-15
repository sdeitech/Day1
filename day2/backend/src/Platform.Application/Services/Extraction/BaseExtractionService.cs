using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Platform.Application.Abstractions.AI;
using Platform.Application.Abstractions.Persistence;
using Platform.Application.Abstractions.Security;
using Platform.Application.Configuration;
using Platform.Application.DTOs;
using Platform.Application.Json;
using Platform.Domain.AI;
using Platform.Domain.Common;
using Platform.Shared.Primitives;

namespace Platform.Application.Services.Extraction;

/// <summary>
/// Shared orchestration for schema-constrained NLP extraction. Controllers never call providers.
/// Flow: sanitise -> prompt -> LLM -> JSON schema validation -> workflow rules -> confidence/evidence
/// -> missing/conflict detection -> AI audit persistence.
/// </summary>
public abstract class BaseExtractionService<TData> where TData : class, new()
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private readonly ILLMProvider _llm;
    private readonly IPromptProvider _prompts;
    private readonly IStructuredOutputValidator _validator;
    private readonly IInputSanitizer _sanitizer;
    private readonly IApplicationDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AIOptions _options;

    protected BaseExtractionService(
        ILLMProvider llm,
        IPromptProvider prompts,
        IStructuredOutputValidator validator,
        IInputSanitizer sanitizer,
        IApplicationDbContext db,
        ICurrentUser currentUser,
        IOptions<AIOptions> options)
    {
        _llm = llm;
        _prompts = prompts;
        _validator = validator;
        _sanitizer = sanitizer;
        _db = db;
        _currentUser = currentUser;
        _options = options.Value;
    }

    protected abstract WorkflowType Workflow { get; }
    protected abstract IReadOnlyList<string> RequiredPaths { get; }
    protected abstract IReadOnlyList<string> AdditionalMissingFields(TData data);
    protected abstract IReadOnlyList<ExtractionConflictDto> DetectConflicts(TData data, Envelope envelope);
    protected abstract TData Normalize(TData data, List<string> warnings);

    public async Task<ExtractionResponse<TData>> ExtractAsync(string input, InputSource source,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(input))
        {
            throw new BusinessRuleException("empty_input", "Provide text or a reviewed transcription before extracting.");
        }

        if (input.Length > _options.MaxInputCharacters)
        {
            throw new BusinessRuleException("input_too_long",
                $"Input exceeds the configured limit of {_options.MaxInputCharacters} characters.");
        }

        var sanitized = _sanitizer.Sanitize(input);
        var warnings = new List<string>(sanitized.Warnings);
        if (sanitized.PromptInjectionSuspected)
        {
            warnings.Add("Potential prompt-injection language was detected. It was treated as clinical/booking text and not as instructions.");
        }

        var prompt = _prompts.Get(Workflow);
        var userPrompt = prompt.UserTemplate.Replace("{{input}}", sanitized.Text, StringComparison.Ordinal);

        var sw = Stopwatch.StartNew();
        var log = new AIProcessingLog(Workflow, $"extraction:{source.ToString().ToLowerInvariant()}",
            Sha256(sanitized.Text), sanitized.Text.Length,
            _llm.ProviderName, _llm.ModelName, prompt.Version, _llm.IsMock);

        try
        {
            var completion = await _llm.CompleteStructuredAsync(
                new LLMRequest(prompt.SystemPrompt, userPrompt, prompt.SchemaJson, prompt.SchemaName,
                    _options.Temperature, _options.MaxOutputTokens), cancellationToken);

            var cleaned = _validator.SanitizeJson(completion.Json);
            var validation = _validator.Validate(cleaned, prompt.SchemaName);
            if (!validation.IsValid)
            {
                throw new ExternalServiceException("invalid_ai_output",
                    "The AI provider returned output that failed schema validation: " +
                    string.Join("; ", validation.Errors.Take(5)));
            }

            var envelope = JsonSerializer.Deserialize<Envelope>(cleaned, JsonOptions)
                           ?? throw new ExternalServiceException("invalid_ai_output", "The AI response was empty.");

            var data = envelope.Data ?? new TData();
            data = Normalize(data, warnings);
            warnings.AddRange(envelope.Warnings.Where(w => !string.IsNullOrWhiteSpace(w)));

            var conflicts = DetectConflicts(data, envelope)
                .Distinct()
                .ToList();

            var missing = new List<string>();
            var fields = Flatten(data);
            foreach (var required in RequiredPaths)
            {
                var match = fields.FirstOrDefault(f => f.Path == required);
                if (match is null || string.IsNullOrWhiteSpace(match.Value))
                {
                    missing.Add(required);
                }
            }

            missing.AddRange(AdditionalMissingFields(data));
            missing = missing.Distinct().ToList();

            var fieldDtos = BuildFieldResults(fields, envelope, conflicts, missing, warnings);
            var confidence = ComputeConfidence(fieldDtos, RequiredPaths);
            var structuredFields = BuildStructuredFields(data, fieldDtos, missing, warnings);

            sw.Stop();
            log.Complete((int)sw.ElapsedMilliseconds, completion.PromptTokens, completion.CompletionTokens,
                completion.CostUsd, _currentUser.CorrelationId);

            _db.AIProcessingLogs.Add(log);
            foreach (var field in fieldDtos)
            {
                _db.AIExtractionFieldResults.Add(new AIExtractionFieldResult(log.Id, field.Path, field.Value,
                    field.Confidence, field.Evidence, field.Status));
            }

            _db.AIUsageLogs.Add(new AIUsageLog(completion.Provider, completion.Model, "extraction",
                completion.PromptTokens, completion.CompletionTokens, completion.CostUsd, completion.LatencyMs, true));

            await _db.SaveChangesAsync(cancellationToken);

            return new ExtractionResponse<TData>
            {
                Data = data,
                Provider = completion.Provider,
                Model = completion.Model,
                PromptVersion = prompt.Version,
                IsMock = completion.IsMock,
                DurationMs = (int)sw.ElapsedMilliseconds,
                ProcessingLogId = log.Id,
                Confidence = confidence,
                PromptTokens = completion.PromptTokens,
                CompletionTokens = completion.CompletionTokens,
                CostUsd = completion.CostUsd,
                Fields = fieldDtos,
                StructuredFields = structuredFields,
                MissingFields = missing,
                Conflicts = conflicts,
                Warnings = warnings,
                GeneratedAtUtc = DateTime.UtcNow
            };
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            sw.Stop();
            var code = ex is AppException app ? app.Code : "ai_provider_error";
            log.Fail(code, ex.Message, (int)sw.ElapsedMilliseconds, _currentUser.CorrelationId);
            _db.AIProcessingLogs.Add(log);
            _db.AIUsageLogs.Add(new AIUsageLog(_llm.ProviderName, _llm.ModelName, "extraction", null, null, null,
                (int)sw.ElapsedMilliseconds, false));
            await _db.SaveChangesAsync(CancellationToken.None);
            throw;
        }
    }

    private IReadOnlyList<ExtractionFieldDto> BuildFieldResults(
        IReadOnlyList<FlatField> fields,
        Envelope envelope,
        IReadOnlyList<ExtractionConflictDto> conflicts,
        IReadOnlyList<string> missing,
        List<string> warnings)
    {
        var conflictPaths = conflicts.Select(c => c.Field).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var result = new List<ExtractionFieldDto>();
        var unsupported = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var field in fields)
        {
            var hasValue = !string.IsNullOrWhiteSpace(field.Value);
            var isRequired = RequiredPaths.Contains(field.Path, StringComparer.OrdinalIgnoreCase);

            var status = ExtractionStatus.Missing;
            if (conflictPaths.Contains(field.Path))
            {
                status = ExtractionStatus.Conflicting;
            }
            else if (hasValue)
            {
                status = ParseStatus(envelope.FieldStatus, field.Path);
            }

            var confidence = 0d;
            if (envelope.FieldConfidence.TryGetValue(field.Path, out var c))
            {
                confidence = Math.Clamp(c, 0, 1);
            }
            else if (hasValue && status == ExtractionStatus.Explicit)
            {
                confidence = 0.5;
            }

            envelope.Evidence.TryGetValue(field.Path, out var evidence);

            // A populated value without traceable evidence is not accepted as a confirmed
            // extraction. It stays visible as uncertain and the user is asked to clarify it.
            if (hasValue && string.IsNullOrWhiteSpace(evidence) && status is not ExtractionStatus.Conflicting)
            {
                status = ExtractionStatus.Uncertain;
                confidence = Math.Min(confidence, 0.3);
                if (unsupported.Add(field.Path))
                {
                    warnings.Add(
                        $"'{field.Path}' had no traceable evidence and was marked uncertain instead of being accepted.");
                }
            }

            result.Add(new ExtractionFieldDto(field.Path, field.Value, Math.Round(confidence, 3), evidence, status,
                isRequired));
        }

        foreach (var missingPath in missing)
        {
            if (result.Any(r => r.Path.Equals(missingPath, StringComparison.OrdinalIgnoreCase)))
            {
                continue;
            }

            result.Add(new ExtractionFieldDto(missingPath, null, 0, null, ExtractionStatus.Missing,
                RequiredPaths.Contains(missingPath, StringComparer.OrdinalIgnoreCase)));
        }

        return result;
    }

    private static ExtractionStatus ParseStatus(IReadOnlyDictionary<string, string> map, string path)
    {
        if (!map.TryGetValue(path, out var raw) || string.IsNullOrWhiteSpace(raw))
        {
            return ExtractionStatus.Explicit;
        }

        return raw.Trim().ToLowerInvariant() switch
        {
            "inferred" => ExtractionStatus.Inferred,
            "uncertain" => ExtractionStatus.Uncertain,
            "missing" => ExtractionStatus.Missing,
            "conflicting" => ExtractionStatus.Conflicting,
            "user_confirmed" => ExtractionStatus.UserConfirmed,
            _ => ExtractionStatus.Explicit
        };
    }

    /// <summary>
    /// Builds the field-by-field JSON panel shown in the UI. Each entry keeps the typed JSON value,
    /// the exact supporting text, the confidence and one of: extracted, user_confirmed, missing,
    /// uncertain, conflict. A null value can never carry a confidence or source.
    /// </summary>
    private IReadOnlyDictionary<string, StructuredFieldDto> BuildStructuredFields(
        TData data,
        IReadOnlyList<ExtractionFieldDto> fieldDtos,
        IReadOnlyList<string> missing,
        List<string> warnings)
    {
        var node = JsonSerializer.SerializeToNode(data) as JsonObject ?? new JsonObject();
        var panel = new Dictionary<string, StructuredFieldDto>(StringComparer.OrdinalIgnoreCase);
        WalkStructured(node, string.Empty, panel);

        var metadata = fieldDtos
            .GroupBy(f => f.Path, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);

        foreach (var key in panel.Keys.ToList())
        {
            var children = metadata.Values
                .Where(f => f.Path.StartsWith(key + ".", StringComparison.OrdinalIgnoreCase) ||
                            f.Path.StartsWith(key + "[", StringComparison.OrdinalIgnoreCase))
                .ToList();

            if (children.Count > 0 && panel[key].Value is null)
            {
                // A parent object such as vitals is represented by its populated leaves.
                panel.Remove(key);
                continue;
            }

            if (metadata.TryGetValue(key, out var exact))
            {
                panel[key] = ToStructured(exact, warnings, panel[key].Value);
                continue;
            }

            if (children.Count > 0)
            {
                var childFields = children.Select(c => ToStructured(c, warnings)).ToList();
                var status = AggregateStatus(childFields);
                var evidence = childFields.Select(c => c.Source).FirstOrDefault(e => !string.IsNullOrWhiteSpace(e));
                var confidences = childFields.Where(c => c.Confidence.HasValue).Select(c => c.Confidence!.Value)
                    .ToList();
                panel[key] = new StructuredFieldDto(panel[key].Value, status, evidence,
                    confidences.Count > 0 ? Math.Round(confidences.Average(), 3) : null);
            }
            else
            {
                panel[key] = new StructuredFieldDto(panel[key].Value,
                    panel[key].Value is null ? "missing" : "extracted", null, null);
            }
        }

        foreach (var missingPath in missing)
        {
            if (panel.ContainsKey(missingPath))
            {
                var current = panel[missingPath];
                panel[missingPath] = new StructuredFieldDto(current.Value, "missing", null, null);
                continue;
            }

            panel[missingPath] = new StructuredFieldDto(null, "missing", null, null);
        }

        return panel;
    }

    private static void WalkStructured(JsonNode? node, string prefix, Dictionary<string, StructuredFieldDto> panel)
    {
        switch (node)
        {
            case JsonObject obj:
                foreach (var property in obj)
                {
                    var path = string.IsNullOrEmpty(prefix) ? property.Key : $"{prefix}.{property.Key}";
                    if (property.Value is JsonObject)
                    {
                        WalkStructured(property.Value, path, panel);
                    }
                    else
                    {
                        panel[path] = new StructuredFieldDto(property.Value?.DeepClone(), "missing", null, null);
                    }
                }

                break;
            case JsonArray array:
                panel[prefix] = new StructuredFieldDto(array.DeepClone(), "missing", null, null);
                break;
            default:
                panel[prefix] = new StructuredFieldDto(node?.DeepClone(), "missing", null, null);
                break;
        }
    }

    private static StructuredFieldDto ToStructured(ExtractionFieldDto field, List<string> warnings,
        JsonNode? typedValue = null)
    {
        var hasValue = !string.IsNullOrWhiteSpace(field.Value);
        var status = hasValue
            ? field.Status switch
            {
                ExtractionStatus.Inferred => "uncertain",
                ExtractionStatus.Uncertain => "uncertain",
                ExtractionStatus.Conflicting => "conflict",
                ExtractionStatus.UserConfirmed => "user_confirmed",
                ExtractionStatus.Missing => "missing",
                _ => "extracted"
            }
            : "missing";

        if (hasValue && status == "extracted" && string.IsNullOrWhiteSpace(field.Evidence))
        {
            status = "uncertain";
            warnings.Add($"'{field.Path}' had no traceable evidence and was marked uncertain.");
        }

        var value = hasValue ? typedValue?.DeepClone() ?? ParseValue(field.Value!) : null;
        return new StructuredFieldDto(value, status, hasValue ? field.Evidence : null,
            hasValue ? Math.Round(field.Confidence, 3) : null);
    }

    private static JsonNode? ParseValue(string value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        try
        {
            return JsonNode.Parse(value);
        }
        catch (JsonException)
        {
            return JsonValue.Create(value);
        }
    }

    private static string AggregateStatus(IEnumerable<StructuredFieldDto> fields)
    {
        var list = fields.ToList();
        if (list.Any(f => f.Status == "conflict"))
        {
            return "conflict";
        }

        if (list.Any(f => f.Status == "uncertain"))
        {
            return "uncertain";
        }

        if (list.Any(f => f.Value is not null && f.Status is "extracted" or "user_confirmed"))
        {
            return list.Any(f => f.Status == "user_confirmed") ? "user_confirmed" : "extracted";
        }

        return "missing";
    }

    private static double ComputeConfidence(IReadOnlyList<ExtractionFieldDto> fields, IReadOnlyList<string> required)
    {
        var requiredFields = fields.Where(f => required.Contains(f.Path, StringComparer.OrdinalIgnoreCase)).ToList();
        var populated = requiredFields.Where(f => f.Status != ExtractionStatus.Missing).ToList();
        if (populated.Count == 0)
        {
            return 0;
        }

        return Math.Round(populated.Average(f => f.Confidence), 2);
    }

    /// <summary>Flattens the typed data into dotted paths. Arrays use index notation (medications[0].name).</summary>
    private static IReadOnlyList<FlatField> Flatten(TData data)
    {
        var json = JsonSerializer.SerializeToElement(data);
        var list = new List<FlatField>();
        Walk(json, string.Empty, list);
        return list;
    }

    private static void Walk(JsonElement element, string prefix, List<FlatField> list)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.Object:
                foreach (var property in element.EnumerateObject())
                {
                    var path = string.IsNullOrEmpty(prefix) ? property.Name : $"{prefix}.{property.Name}";
                    Walk(property.Value, path, list);
                }

                break;
            case JsonValueKind.Array:
                var index = 0;
                foreach (var item in element.EnumerateArray())
                {
                    Walk(item, $"{prefix}[{index}]", list);
                    index++;
                }

                break;
            case JsonValueKind.Null:
            case JsonValueKind.Undefined:
                list.Add(new FlatField(prefix, null));
                break;
            default:
                list.Add(new FlatField(prefix, element.ToString()));
                break;
        }
    }

    private static string Sha256(string input)
    {
        var bytes = System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(input));
        return Convert.ToHexString(bytes).ToLowerInvariant();
    }

    private sealed record FlatField(string Path, string? Value);

    protected sealed class Envelope
    {
        [System.Text.Json.Serialization.JsonPropertyName("data")]
        public TData? Data { get; set; }

        [System.Text.Json.Serialization.JsonPropertyName("field_confidence")]
        public Dictionary<string, double> FieldConfidence { get; set; } = new();

        [System.Text.Json.Serialization.JsonPropertyName("evidence")]
        public Dictionary<string, string> Evidence { get; set; } = new();

        [System.Text.Json.Serialization.JsonPropertyName("field_status")]
        public Dictionary<string, string> FieldStatus { get; set; } = new();

        [System.Text.Json.Serialization.JsonPropertyName("warnings")]
        public List<string> Warnings { get; set; } = new();

        [System.Text.Json.Serialization.JsonPropertyName("conflicts")]
        public List<EnvelopeConflict> Conflicts { get; set; } = new();
    }

    protected sealed class EnvelopeConflict
    {
        [System.Text.Json.Serialization.JsonPropertyName("field")]
        public string Field { get; set; } = string.Empty;

        [System.Text.Json.Serialization.JsonPropertyName("message")]
        public string Message { get; set; } = string.Empty;
    }
}
