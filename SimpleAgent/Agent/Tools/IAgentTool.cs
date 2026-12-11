using System.Text.Encodings.Web;
using System.Text.Json;

namespace SimpleAgent.Agent.Tools;

/// <summary>Per-request context passed to tools (e.g. whose bookings to touch).</summary>
public sealed record ToolContext(string ConversationId);

/// <summary>What a tool hands back to the model.</summary>
public sealed record ToolOutcome(string Content, bool IsError = false)
{
    /// <summary>
    /// JSON settings for text sent to the model: keeps apostrophes, accents and symbols readable
    /// ("isn't", "São Paulo") instead of '-style escapes. Never used for HTML output.
    /// </summary>
    public static readonly JsonSerializerOptions ModelJson = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public static ToolOutcome Ok(object payload) => new(JsonSerializer.Serialize(payload, ModelJson));
    public static ToolOutcome Fail(string message) => new(message, IsError: true);
}

/// <summary>
/// A tool the agent can call. It is provider-neutral: name, description and a JSON schema
/// for its parameters. The same tool works with OpenAI, Sarvam AI or any other
/// OpenAI-compatible model. To add a capability, implement this and register it in Program.cs.
/// </summary>
public interface IAgentTool
{
    string Name { get; }

    /// <summary>Tells the model when and how to use the tool.</summary>
    string Description { get; }

    /// <summary>JSON schema (type: object) describing the tool's arguments.</summary>
    JsonElement ParametersSchema { get; }

    Task<ToolOutcome> ExecuteAsync(
        IReadOnlyDictionary<string, JsonElement> input,
        ToolContext context,
        CancellationToken cancellationToken);
}
