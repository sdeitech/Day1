using System.Text.Json;
using System.Text.Json.Nodes;
using Json.Schema;
using Platform.Application.Abstractions.AI;
using Platform.Application.Abstractions.Persistence;

namespace Platform.AI;

/// <summary>
/// Validates model output against the same JSON schema that was supplied to the provider. A response
/// that fails validation is never partially accepted: the extraction pipeline fails closed.
/// </summary>
public sealed class StructuredOutputValidator : IStructuredOutputValidator
{
    private static readonly EvaluationOptions Options = new()
    {
        OutputFormat = OutputFormat.List,
        RequireFormatValidation = true,
        OnlyKnownFormats = true
    };

    private readonly IReadOnlyDictionary<string, JsonSchema> _schemas;

    public StructuredOutputValidator(IPromptProvider prompts)
    {
        _schemas = prompts.GetAll().ToDictionary(p => p.SchemaName,
            p => JsonSchema.FromText(p.SchemaJson), StringComparer.OrdinalIgnoreCase);
    }

    public SchemaValidationResult Validate(string json, string schemaName)
    {
        if (!_schemas.TryGetValue(schemaName, out var schema))
        {
            return new SchemaValidationResult(false, new[] { $"Unknown schema '{schemaName}'." });
        }

        JsonNode? node;
        try
        {
            node = JsonNode.Parse(json);
        }
        catch (JsonException ex)
        {
            return new SchemaValidationResult(false, new[] { $"Invalid JSON: {ex.Message}" });
        }

        if (node is null)
        {
            return new SchemaValidationResult(false, new[] { "The response was empty." });
        }

        var results = schema.Evaluate(node, Options);
        if (results.IsValid)
        {
            return new SchemaValidationResult(true, Array.Empty<string>());
        }

        var errors = new List<string>();
        Collect(results, errors);
        if (errors.Count == 0)
        {
            errors.Add("The response did not satisfy the JSON schema.");
        }

        return new SchemaValidationResult(false, errors.Distinct().Take(25).ToList());
    }

    public string SanitizeJson(string rawOutput)
    {
        if (string.IsNullOrWhiteSpace(rawOutput))
        {
            return string.Empty;
        }

        var text = rawOutput.Trim();

        // Remove a leading/trailing markdown fence. We never repair or invent JSON content.
        if (text.StartsWith("```", StringComparison.Ordinal))
        {
            var firstNewline = text.IndexOf('\n');
            if (firstNewline > 0)
            {
                text = text[(firstNewline + 1)..];
            }

            var fence = text.LastIndexOf("```", StringComparison.Ordinal);
            if (fence >= 0)
            {
                text = text[..fence];
            }
        }

        // If the provider added prose around the object, keep the outermost JSON object.
        var start = text.IndexOf('{');
        var end = text.LastIndexOf('}');
        if (start >= 0 && end > start)
        {
            text = text[start..(end + 1)];
        }

        return text.Trim();
    }

    private static void Collect(EvaluationResults results, List<string> errors)
    {
        if (results.Errors is { Count: > 0 })
        {
            foreach (var error in results.Errors)
            {
                var location = results.InstanceLocation.ToString();
                var prefix = string.IsNullOrEmpty(location) || location == "/" ? "root" : location;
                errors.Add($"{prefix}: {error.Value}");
            }
        }

        if (results.Details is null)
        {
            return;
        }

        foreach (var detail in results.Details)
        {
            Collect(detail, errors);
        }
    }
}
