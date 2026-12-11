namespace BookingAgent.Core.Agent;

// Provider-neutral conversation types. The orchestrator and the database only know these;
// the Anthropic SDK types stay inside the Infrastructure project.

public enum AiBlockKind { Text, ToolUse, ToolResult, Thinking, RedactedThinking }

public sealed record AiBlock(
    AiBlockKind Kind,
    string? Text = null,          // Text / Thinking text / RedactedThinking data / ToolResult content
    string? ToolUseId = null,     // ToolUse id, or the id a ToolResult answers
    string? ToolName = null,
    string? InputJson = null,     // ToolUse input as a JSON object
    string? Signature = null,     // Thinking signature (must be echoed back unchanged)
    bool IsError = false);        // ToolResult only

public sealed record AiMessage(string Role, IReadOnlyList<AiBlock> Blocks)
{
    public const string User = "user";
    public const string Assistant = "assistant";
}

public enum AiStopReason { EndTurn, ToolUse, MaxTokens, Refusal, Other }

public sealed record AiResponse(IReadOnlyList<AiBlock> Blocks, AiStopReason StopReason);

public sealed record AiToolDefinition(string Name, string Description, string InputSchemaJson);

public sealed record AiRequest(string System, IReadOnlyList<AiToolDefinition> Tools, IReadOnlyList<AiMessage> Messages);

public interface IAiChatClient
{
    /// <exception cref="Common.AiUnavailableException">The provider is unreachable, rate limited or rejected the call.</exception>
    Task<AiResponse> CompleteAsync(AiRequest request, CancellationToken ct);
}
