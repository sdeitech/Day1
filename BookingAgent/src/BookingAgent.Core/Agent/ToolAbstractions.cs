using System.Text.Json;
using BookingAgent.Core.Common;

namespace BookingAgent.Core.Agent;

/// <summary>Who the tool runs for. Always taken from the authenticated request, never from model output.</summary>
public sealed record ToolContext(string UserId, Guid ConversationId);

public sealed record ToolOutcome(bool IsError, string Json, string Summary);

public sealed record ConfirmationLine(string Label, string Value);

/// <param name="Fingerprint">
/// Identity of what the user was shown (item, time, price...). It is recomputed at execution time;
/// if it differs, the details changed since approval and the action is refused.
/// </param>
public sealed record ConfirmationPrompt(string Title, IReadOnlyList<ConfirmationLine> Lines, string Fingerprint);

/// <summary>One capability the agent can use. Registered in DI and discovered through <see cref="IToolRegistry"/>.</summary>
public interface IAgentTool
{
    /// <summary>Capability group, e.g. "healthcare" or "flowers".</summary>
    string Capability { get; }
    /// <summary>Short user-facing label shown as a progress step, e.g. "Searching doctors".</summary>
    string Label { get; }
    AiToolDefinition Definition { get; }
}

/// <summary>Information-only tool: safe to run immediately.</summary>
public interface IReadTool : IAgentTool
{
    Task<ToolOutcome> ExecuteAsync(ToolContext context, JsonElement input, CancellationToken ct);
}

/// <summary>
/// Commitment tool: the model can only ask for it. The orchestrator calls <see cref="PrepareAsync"/> to validate and
/// build the confirmation, stores a pending action, and calls <see cref="ExecuteApprovedAsync"/> only after the
/// authenticated user has approved it.
/// </summary>
public interface ICommitTool : IAgentTool
{
    Task<ConfirmationPrompt> PrepareAsync(ToolContext context, JsonElement input, CancellationToken ct);

    Task<ToolOutcome> ExecuteApprovedAsync(ToolContext context, JsonElement input, string approvedFingerprint, CancellationToken ct);
}

public interface IToolRegistry
{
    IReadOnlyList<AiToolDefinition> Definitions { get; }
    IAgentTool? Find(string name);
}

public sealed class ToolRegistry : IToolRegistry
{
    private readonly Dictionary<string, IAgentTool> _tools;

    public ToolRegistry(IEnumerable<IAgentTool> tools)
    {
        _tools = tools.ToDictionary(t => t.Definition.Name, StringComparer.Ordinal);
        Definitions = _tools.Values.Select(t => t.Definition).ToList();
    }

    public IReadOnlyList<AiToolDefinition> Definitions { get; }

    public IAgentTool? Find(string name) => _tools.GetValueOrDefault(name);
}

/// <summary>Validated access to model-supplied tool arguments. Never trust them: every read validates.</summary>
public readonly struct ToolInput(JsonElement element)
{
    public string RequireString(string name, int maxLength = 300)
    {
        var value = OptionalString(name, maxLength);
        return string.IsNullOrWhiteSpace(value) ? throw new BusinessRuleException($"'{name}' is required.") : value;
    }

    public string? OptionalString(string name, int maxLength = 300)
    {
        if (!TryGet(name, out var v) || v.ValueKind == JsonValueKind.Null) return null;
        if (v.ValueKind != JsonValueKind.String) throw new BusinessRuleException($"'{name}' must be text.");
        var s = v.GetString()!.Trim();
        if (s.Length > maxLength) throw new BusinessRuleException($"'{name}' is too long.");
        return s.Length == 0 ? null : s;
    }

    public int RequireInt(string name)
    {
        if (!TryGet(name, out var v) || v.ValueKind != JsonValueKind.Number || !v.TryGetInt32(out var i))
            throw new BusinessRuleException($"'{name}' must be a whole number.");
        return i;
    }

    public decimal? OptionalDecimal(string name)
    {
        if (!TryGet(name, out var v) || v.ValueKind == JsonValueKind.Null) return null;
        if (v.ValueKind != JsonValueKind.Number || !v.TryGetDecimal(out var d) || d <= 0)
            throw new BusinessRuleException($"'{name}' must be a positive number.");
        return d;
    }

    public DateOnly RequireDate(string name)
    {
        var s = RequireString(name, 10);
        return DateOnly.TryParseExact(s, "yyyy-MM-dd", null, System.Globalization.DateTimeStyles.None, out var d)
            ? d : throw new BusinessRuleException($"'{name}' must be a date in YYYY-MM-DD format.");
    }

    public DateTime RequireDateTime(string name)
    {
        var s = RequireString(name, 16);
        return DateTime.TryParseExact(s, "yyyy-MM-dd'T'HH:mm", null, System.Globalization.DateTimeStyles.None, out var d)
            ? d : throw new BusinessRuleException($"'{name}' must be a local date-time in YYYY-MM-DDTHH:mm format.");
    }

    private bool TryGet(string name, out JsonElement value)
    {
        value = default;
        return element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out value);
    }
}
