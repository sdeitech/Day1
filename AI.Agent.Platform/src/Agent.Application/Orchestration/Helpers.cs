using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Agent.Application.Abstractions;
using Agent.Domain.Entities;
using Agent.Shared.Security;

namespace Agent.Application.Orchestration;

/// <summary>
/// Deterministic detection of an explicit yes/no reply to a pending confirmation. Only short, unambiguous
/// replies count; anything else is handled by the LLM (which cannot execute commits itself).
/// </summary>
public static partial class ConfirmationDetector
{
    public static bool IsAffirmative(string message) => AffirmativeRegex().IsMatch(Normalize(message));

    public static bool IsNegative(string message) => NegativeRegex().IsMatch(Normalize(message));

    private static string Normalize(string message) => message.Trim().ToLowerInvariant().Replace('’', '\'');

    [GeneratedRegex(@"^(yes|yeah|yep|yup|y|sure|ok|okay|confirm|confirmed|i confirm|please confirm|yes please|yes,? (please )?(confirm|book it|go ahead|proceed|place (the|my) order)|book it|go ahead|proceed|place (the|my) order|that'?s (correct|right)|correct|sounds good|looks good|do it)[\s.,!]*(please|thanks|thank you)?[\s.!]*$")]
    private static partial Regex AffirmativeRegex();

    [GeneratedRegex(@"^(no|nope|nah|cancel|don'?t|do not|stop|not now|no thanks|no,? thank you|wait)[\s.!]*$")]
    private static partial Regex NegativeRegex();
}

/// <summary>Output guard: removes transaction references the platform did not issue (anti-fabrication).</summary>
public static partial class ResponseGuard
{
    public static string RemoveUnverifiedReferences(string text, IReadOnlySet<string> knownReferences)
    {
        if (string.IsNullOrEmpty(text)) return text;
        return ReferenceRegex().Replace(text, m =>
            knownReferences.Contains(m.Value) ? m.Value : "[reference pending verification]");
    }

    /// <summary>Extracts reference-shaped tokens (same pattern the guard checks).</summary>
    public static IEnumerable<string> ExtractReferences(string text) =>
        string.IsNullOrEmpty(text) ? [] : ReferenceRegex().Matches(text).Select(m => m.Value);

    // Reference formats issued by the platform adapters (APT-, ORD-, PAY-, DEMO-).
    [GeneratedRegex(@"\b(?:DEMO-)?(?:APT|ORD|PAY)-[A-Z0-9]{4,}(?:-[A-Z0-9]+)*\b")]
    private static partial Regex ReferenceRegex();
}

/// <summary>Builds the system prompt: core rules + versioned agent prompt + server-side workflow facts.</summary>
public sealed class PromptBuilder(TimeProvider time, Microsoft.Extensions.Options.IOptions<OrchestratorOptions> options)
{
    private static readonly Lazy<string> CoreRules = new(() =>
    {
        using var stream = typeof(PromptBuilder).Assembly.GetManifestResourceStream("Agent.Application.Prompts.core-rules.md")
                           ?? throw new InvalidOperationException("Core rules prompt resource missing.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    });

    public static string CoreRulesText => CoreRules.Value;

    public string Build(AgentConfiguration agent, string agentPrompt, WorkflowContext workflow, IReadOnlyList<string> missingFields,
        ConfirmationRecord? pending, IEnumerable<string> systemNotes, bool isDemo)
    {
        var zone = ResolveZone(options.Value.TimeZone);
        var now = TimeZoneInfo.ConvertTime(time.GetUtcNow(), zone);

        var sb = new StringBuilder();
        sb.AppendLine(CoreRules.Value).AppendLine();
        sb.AppendLine("# Agent instructions").AppendLine(agentPrompt).AppendLine();
        sb.AppendLine("# Runtime context (authoritative, provided by the platform)");
        sb.AppendLine($"- Current local date/time: {now:dddd yyyy-MM-dd HH:mm} ({zone.Id}). All business times are local to this zone.");
        sb.AppendLine($"- Agent: {agent.Name}. Supported languages: {string.Join(", ", agent.SupportedLanguages)}.");
        if (!string.IsNullOrWhiteSpace(agent.BusinessHours)) sb.AppendLine($"- Business hours: {agent.BusinessHours}.");
        if (isDemo) sb.AppendLine("- DEMO MODE: integrations are simulated with synthetic data. When a transaction completes, mention that it is a demo booking/order.");
        sb.AppendLine($"- Workflow state: {workflow.State}. Intent: {workflow.Intent ?? "not yet identified"}.");
        sb.AppendLine($"- Identity verified: {(workflow.IsIdentityVerified ? $"yes ({workflow.VerifiedSubjectType})" : "no")}.");

        sb.AppendLine("- Collected information:");
        if (workflow.Data.Count == 0) sb.AppendLine("  - (none yet)");
        foreach (var (key, value) in workflow.Data)
            sb.AppendLine($"  - {key}: {(SensitiveDataMasker.IsSensitiveKey(key) ? "(provided)" : value)}");
        if (missingFields.Count > 0) sb.AppendLine($"- Still required before booking: {string.Join(", ", missingFields)}.");

        if (pending is not null)
            sb.AppendLine($"- A summary is awaiting the user's confirmation (expires {pending.ExpiresAt:HH:mm} UTC): {pending.Summary}. Ask the user to confirm with the Confirm button or by replying 'yes'.");
        if (workflow.LastTransactionReference is not null)
            sb.AppendLine($"- Last completed transaction reference: {workflow.LastTransactionReference}.");

        foreach (var note in systemNotes) sb.AppendLine($"- NOTE: {note}");
        return sb.ToString();
    }

    private static TimeZoneInfo ResolveZone(string id)
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById(id); }
        catch (Exception) { return TimeZoneInfo.Utc; }
    }

    public static string SerializeToolResult(ToolExecutionOutcome outcome)
    {
        var payload = outcome.Result.Success
            ? JsonSerializer.Serialize(new { status = "ok", data = outcome.Result.Data }, Shared.Common.JsonDefaults.Web)
            : JsonSerializer.Serialize(new { status = "error", error = outcome.Result.ErrorCode, message = outcome.Result.ErrorMessage }, Shared.Common.JsonDefaults.Web);
        return payload.Length > 12_000 ? payload[..12_000] : payload;
    }
}

public sealed class OrchestratorOptions
{
    public const string Section = "Orchestrator";
    /// <summary>IANA/Windows time zone id used for "today"/"tomorrow" and business times.</summary>
    public string TimeZone { get; set; } = "UTC";
    public int HistoryMessages { get; set; } = 40;
    public int MaxToolCallsPerIteration { get; set; } = 5;
    public int MaxMessageLength { get; set; } = 4000;
    public int TurnLockSeconds { get; set; } = 120;
}
