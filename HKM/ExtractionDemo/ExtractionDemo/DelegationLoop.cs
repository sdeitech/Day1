using System.ComponentModel;
using System.Text.Json;

namespace ExtractionDemo;

// ───────────── Reviewer agent's typed output ─────────────

[Description("Independent review of an extraction against its transcript.")]
public sealed class ReviewResult
{
    [Description("true only if every value is supported by the transcript, statuses are correct and nothing mentioned was left as missing.")]
    public bool Approved { get; set; }

    [Description("Problems found. Empty when approved.")]
    public List<ReviewIssue> Issues { get; set; } = new();
}

public sealed class ReviewIssue
{
    [Description("Field path, e.g. Vitals.BpSystolic or Medications[0]")] public string Field { get; set; } = "";
    [Description("What is wrong and what it should be")] public string Problem { get; set; } = "";
    [Description("Exact words from the transcript that prove the problem, if any")] public string? Evidence { get; set; }
}

// ───────────── Loop records ─────────────

public sealed record AttemptLog(int Attempt, string Stage, string Result, List<string> Issues);

public sealed record LoopOutcome<T>(
    bool Accepted, string Reason, T? Data, List<FieldRow> Rows,
    List<string> Errors, List<string> Warnings, List<AttemptLog> History);

// ───────────── Orchestrator ─────────────
//
//   ┌──────────── Orchestrator (code, deterministic) ────────────┐
//   │  Extractor agent ─▶ Validator (trace + playbook rules)     │
//   │        ▲                 │ errors                          │
//   │        └──── feedback ◀──┤                                 │
//   │                          ▼ passed                          │
//   │                   Reviewer agent                           │
//   │        ┌──── feedback ◀──┤ issues                          │
//   │        ▼                 ▼ approved                        │
//   │     retry           ACCEPTED                               │
//   │  max attempts / no progress  ─▶  ESCALATE TO HUMAN         │
//   └────────────────────────────────────────────────────────────┘
//
public sealed class DelegationLoop<T> where T : class
{
    readonly Func<string, Task<T?>> _extract;            // Extractor agent
    readonly Func<string, Task<ReviewResult?>>? _review; // Reviewer agent (optional)
    readonly Playbook _playbook;
    readonly string _transcript;
    readonly DateOnly _refDate;
    readonly Action<string> _log;

    static readonly JsonSerializerOptions Json = new() { WriteIndented = true, PropertyNamingPolicy = JsonNamingPolicy.CamelCase };

    public DelegationLoop(Func<string, Task<T?>> extract, Func<string, Task<ReviewResult?>>? review,
                          Playbook playbook, string transcript, DateOnly referenceDate, Action<string>? log = null)
    {
        _extract = extract; _review = review; _playbook = playbook;
        _transcript = transcript; _refDate = referenceDate; _log = log ?? Console.WriteLine;
    }

    public async Task<LoopOutcome<T>> RunAsync()
    {
        int max = Math.Max(1, _playbook.Loop.MaxAttempts);
        var history = new List<AttemptLog>();
        List<string> feedback = new();
        string? previousJson = null, lastSignature = null;
        T? data = null; List<FieldRow> rows = new(); List<string> errors = new(), warnings = new();

        for (int attempt = 1; attempt <= max; attempt++)
        {
            _log($"\n── Attempt {attempt}/{max} ──");

            // 1. Delegate to Extractor
            _log("  → Extractor agent");
            try
            {
                data = await _extract(BuildExtractorPrompt(feedback, previousJson));
                if (data is null) throw new JsonException("empty result");
            }
            catch (Exception ex) when (ex is JsonException or InvalidOperationException)
            {
                errors = ["Malformed output — does not match the schema: " + ex.Message];
                history.Add(new(attempt, "extractor", "malformed", errors));
                _log("  ✘ malformed output");
                feedback = errors;
                continue;
            }
            previousJson = JsonSerializer.Serialize(data, Json);

            // 2. Deterministic validation (trace + playbook rules)
            rows = new();
            errors = Validator.CheckTrace(data, _transcript, rows);
            var rr = RuleEngine.Evaluate(_playbook, rows, _refDate);
            errors.AddRange(rr.Errors);
            warnings = rr.Warnings;

            if (errors.Count > 0)
            {
                history.Add(new(attempt, "validator", "rejected", errors));
                _log($"  ✘ Validator: {errors.Count} error(s)");
                errors.ForEach(e => _log("     • " + e));
                if (Stalled(errors, ref lastSignature)) return Escalate("No progress — same errors repeated", data, rows, errors, warnings, history);
                feedback = errors;
                continue;
            }
            _log("  ✔ Validator passed");

            // 3. Delegate to Reviewer (independent second opinion)
            if (_review is not null && _playbook.Loop.UseReviewer)
            {
                _log("  → Reviewer agent");
                ReviewResult? review;
                try { review = await _review(BuildReviewerPrompt(previousJson)); }
                catch (Exception ex) when (ex is JsonException or InvalidOperationException)
                {
                    review = null;
                    _log("  ⚠ Reviewer output malformed: " + ex.Message);
                }

                if (review is null)
                {
                    history.Add(new(attempt, "reviewer", "malformed", []));
                    return Escalate("Reviewer could not complete review", data, rows, ["Reviewer output malformed"], warnings, history);
                }

                if (!review.Approved || review.Issues.Count > 0)
                {
                    errors = review.Issues.Select(i =>
                        $"[Reviewer] {i.Field}: {i.Problem}" + (string.IsNullOrWhiteSpace(i.Evidence) ? "" : $" (transcript: \"{i.Evidence}\")")).ToList();
                    if (errors.Count == 0) errors = ["[Reviewer] Not approved (no details given)"];
                    history.Add(new(attempt, "reviewer", "changes requested", errors));
                    _log($"  ✘ Reviewer: {errors.Count} issue(s)");
                    errors.ForEach(e => _log("     • " + e));
                    if (Stalled(errors, ref lastSignature)) return Escalate("No progress — reviewer issues repeated", data, rows, errors, warnings, history);
                    feedback = errors;
                    continue;
                }
                _log("  ✔ Reviewer approved");
            }

            history.Add(new(attempt, "orchestrator", "accepted", []));
            return new(true, $"Accepted on attempt {attempt}", data, rows, [], warnings, history);
        }

        return Escalate($"Max attempts ({max}) reached", data, rows, errors, warnings, history);
    }

    LoopOutcome<T> Escalate(string reason, T? data, List<FieldRow> rows, List<string> errors, List<string> warnings, List<AttemptLog> history)
    {
        history.Add(new(history.Count == 0 ? 0 : history[^1].Attempt, "orchestrator", "escalated to human", [reason]));
        return new(false, reason + " — escalated to human review", data, rows, errors, warnings, history);
    }

    static bool Stalled(List<string> errors, ref string? lastSignature)
    {
        var sig = string.Join("|", errors.Order());
        bool same = sig == lastSignature;
        lastSignature = sig;
        return same;
    }

    string BuildExtractorPrompt(List<string> feedback, string? previousJson)
    {
        var p = $"""
            Reference date (today): {_refDate:yyyy-MM-dd} ({_refDate.DayOfWeek})

            <transcript>
            {_transcript}
            </transcript>
            """;
        if (feedback.Count == 0 || previousJson is null) return p;

        return p + $"""


            Your previous output was REJECTED. Fix ONLY these problems and return the full corrected output.
            Do not invent values to make errors go away: if something is not in the transcript, mark it missing.
            <problems>
            - {string.Join("\n- ", feedback)}
            </problems>

            <previous_output>
            {previousJson}
            </previous_output>
            """;
    }

    string BuildReviewerPrompt(string extractedJson) => $"""
        Reference date (today): {_refDate:yyyy-MM-dd} ({_refDate.DayOfWeek})

        <transcript>
        {_transcript}
        </transcript>

        <extraction>
        {extractedJson}
        </extraction>
        """;
}
