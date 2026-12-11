using System.ComponentModel.DataAnnotations;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Agent.Application.Abstractions;
using Agent.Domain.Enums;

namespace Agent.Application.Tools;

/// <summary>Arguments type for tools without parameters.</summary>
public sealed class NoArguments;

/// <summary>
/// Typed tool base class: JSON schema is generated from <typeparamref name="TArgs"/>, arguments are
/// deserialized and validated with DataAnnotations before <see cref="ExecuteAsync(ToolContext, TArgs, CancellationToken)"/> runs.
/// </summary>
public abstract class AgentToolBase<TArgs> : IAgentTool where TArgs : class, new()
{
    private static readonly JsonSerializerOptions ArgumentOptions = new(JsonSerializerDefaults.Web)
    {
        NumberHandling = JsonNumberHandling.AllowReadingFromString,
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) },
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Skip,
    };

    public abstract string Name { get; }
    public abstract string Description { get; }
    public abstract string AgentType { get; }
    public abstract ToolRiskLevel Risk { get; }
    public virtual ToolPolicy Policy => ToolPolicy.Default;
    public JsonObject ParametersSchema => ToolSchemaGenerator.For<TArgs>();

    public async Task<ToolResult> ExecuteAsync(ToolContext context, JsonElement arguments, CancellationToken ct)
    {
        TArgs? args;
        try
        {
            args = arguments.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null
                ? new TArgs()
                : arguments.Deserialize<TArgs>(ArgumentOptions);
        }
        catch (JsonException ex)
        {
            return ToolResult.Fail("invalid_arguments", $"Arguments could not be parsed: {ex.Message}");
        }

        if (args is null) return ToolResult.Fail("invalid_arguments", "Arguments are required.");

        var validation = new List<ValidationResult>();
        if (!Validator.TryValidateObject(args, new ValidationContext(args), validation, validateAllProperties: true))
        {
            var message = string.Join("; ", validation.Select(v => v.ErrorMessage));
            return ToolResult.Fail("invalid_arguments", message);
        }

        return await ExecuteAsync(context, args, ct);
    }

    protected abstract Task<ToolResult> ExecuteAsync(ToolContext context, TArgs args, CancellationToken ct);
}
