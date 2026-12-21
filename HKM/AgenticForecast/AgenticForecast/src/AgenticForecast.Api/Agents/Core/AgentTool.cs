using System.Text.Json;
using System.Text.Json.Nodes;
using AgenticForecast.Api.Llm;

namespace AgenticForecast.Api.Agents.Core;

/// <summary>
/// A function an agent can call. The work itself is plain deterministic C#;
/// the LLM only decides when to call it and with what arguments.
/// </summary>
public sealed class AgentTool
{
    private static readonly JsonSerializerOptions Json = new() { WriteIndented = false };

    public string Name { get; }
    public string Description { get; }
    public JsonNode Parameters { get; }
    private readonly Func<JsonObject, CancellationToken, Task<object?>> _handler;

    public AgentTool(string name, string description, string parametersJsonSchema,
        Func<JsonObject, CancellationToken, Task<object?>> handler)
    {
        Name = name;
        Description = description;
        Parameters = JsonNode.Parse(parametersJsonSchema) ?? new JsonObject();
        _handler = handler;
    }

    /// <summary>Convenience for synchronous tools.</summary>
    public AgentTool(string name, string description, string parametersJsonSchema, Func<JsonObject, object?> handler)
        : this(name, description, parametersJsonSchema, (args, _) => Task.FromResult(handler(args))) { }

    public ToolDefinition ToDefinition() => new()
    {
        Function = new FunctionDefinition { Name = Name, Description = Description, Parameters = Parameters.DeepClone() }
    };

    public async Task<string> InvokeAsync(JsonObject args, CancellationToken ct)
    {
        var result = await _handler(args, ct);
        return result switch
        {
            null => "{}",
            string s => s,
            _ => JsonSerializer.Serialize(result, Json)
        };
    }

    public const string NoParameters = """{"type":"object","properties":{}}""";
}

/// <summary>Small helpers for reading tool arguments the model sends.</summary>
public static class ToolArgs
{
    public static string? Str(this JsonObject a, string key) =>
        a.TryGetPropertyValue(key, out var v) && v is not null ? v.ToString() : null;

    public static DateOnly? Date(this JsonObject a, string key) =>
        DateOnly.TryParse(a.Str(key), System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var d) ? d : null;

    public static int? Int(this JsonObject a, string key) =>
        int.TryParse(a.Str(key), out var i) ? i : null;
}
