using Platform.Application.Abstractions.AI;
using Platform.Domain.Common;

namespace Platform.AI;

/// <summary>
/// Serves versioned prompts and JSON schemas from embedded resources. Prompts are code-reviewed
/// artefacts, never user editable and never loaded from the public web root.
/// </summary>
public sealed class PromptProvider : IPromptProvider
{
    private readonly IReadOnlyDictionary<WorkflowType, PromptTemplate> _templates;

    public PromptProvider()
    {
        _templates = new Dictionary<WorkflowType, PromptTemplate>
        {
            [WorkflowType.Clinical] = Build(WorkflowType.Clinical, "clinical-extraction",
                "clinical-extraction.schema.json"),
            [WorkflowType.Logistics] = Build(WorkflowType.Logistics, "logistics-extraction",
                "logistics-extraction.schema.json")
        };
    }

    public PromptTemplate Get(WorkflowType workflow) => _templates[workflow];

    public IReadOnlyList<PromptTemplate> GetAll() => _templates.Values.ToList();

    private static PromptTemplate Build(WorkflowType workflow, string promptFile, string schemaFile)
    {
        var promptJson = EmbeddedResources.StripJsonComments(
            EmbeddedResources.Read($"Prompts.{promptFile}.json"));
        var schemaJson = EmbeddedResources.StripJsonComments(
            EmbeddedResources.Read($"Schemas.{schemaFile}"));

        using var document = System.Text.Json.JsonDocument.Parse(promptJson);
        var root = document.RootElement;

        var name = root.GetProperty("name").GetString() ?? promptFile;
        var version = root.GetProperty("version").GetString() ?? "1.0.0";
        var systemPrompt = root.GetProperty("systemPrompt").GetString() ?? string.Empty;
        var userTemplate = root.GetProperty("userTemplate").GetString() ?? "{{input}}";

        return new PromptTemplate(workflow, name, version, systemPrompt, userTemplate, schemaFile,
            schemaJson, EmbeddedResources.Checksum(promptJson + schemaJson));
    }
}
