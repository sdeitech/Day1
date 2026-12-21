using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace ExtractionDemo;

// ───────────── Playbook model (loaded from playbook.json) ─────────────

public sealed class PlaybookFile
{
    public string Version { get; set; } = "1.0";
    public List<string> CommonInstructions { get; set; } = new();
    public Dictionary<string, Playbook> Playbooks { get; set; } = new();

    public static PlaybookFile Load(string path) =>
        JsonSerializer.Deserialize<PlaybookFile>(File.ReadAllText(path),
            new JsonSerializerOptions { PropertyNameCaseInsensitive = true, ReadCommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true })
        ?? throw new InvalidOperationException($"Cannot read playbook {path}");

    public Playbook Get(string mode) =>
        Playbooks.TryGetValue(mode, out var p) ? p : throw new InvalidOperationException($"No playbook named '{mode}' in playbook.json");

    public string BuildInstructions(Playbook p) =>
        string.Join("\n", p.Instructions) + "\n\nRULES (strict):\n- " + string.Join("\n- ", CommonInstructions);
}

public sealed class Playbook
{
    public string AgentName { get; set; } = "Extractor";
    public List<string> Instructions { get; set; } = new();
    public List<Rule> Rules { get; set; } = new();
    public LoopSettings Loop { get; set; } = new();
}

public sealed class LoopSettings
{
    public int MaxAttempts { get; set; } = 3;
    public bool UseReviewer { get; set; } = true;
    public string ReviewerName { get; set; } = "Reviewer";
    public List<string> ReviewerInstructions { get; set; } = new();
}

public sealed class Rule
{
    public string Field { get; set; } = "";          // e.g. "Age", "Vitals.BpSystolic", "Medications[*]"
    public string Type { get; set; } = "";           // required | mustBeExtracted | range | regex | allowed | date | greaterThan | minItems
    public string Severity { get; set; } = "reject"; // reject | warn
    public string? Message { get; set; }

    public double? Min { get; set; }
    public double? Max { get; set; }
    public string? Pattern { get; set; }
    public List<string>? Values { get; set; }
    public string? OtherField { get; set; }
    public bool NotPast { get; set; }
    public int? MaxDaysAhead { get; set; }
}

// ───────────── Rule engine ─────────────

public sealed record RuleResult(List<string> Errors, List<string> Warnings);

public static class RuleEngine
{
    public static RuleResult Evaluate(Playbook playbook, List<FieldRow> rows, DateOnly referenceDate)
    {
        var errors = new List<string>();
        var warnings = new List<string>();

        foreach (var rule in playbook.Rules)
        {
            var target = rule.Severity.Equals("warn", StringComparison.OrdinalIgnoreCase) ? warnings : errors;
            foreach (var problem in Check(rule, rows, referenceDate))
                target.Add(rule.Message is null ? problem : $"{problem} — {rule.Message}");
        }
        return new RuleResult(errors, warnings);
    }

    static IEnumerable<string> Check(Rule r, List<FieldRow> rows, DateOnly refDate)
    {
        var type = r.Type.Trim().ToLowerInvariant();

        if (type == "minitems")
        {
            var itemPattern = new Regex("^" + Regex.Escape(r.Field) + @"\[\d+\]$");
            int count = rows.Count(x => itemPattern.IsMatch(x.Path) && x.Status != "missing");
            if (count < (r.Min ?? 1)) yield return $"{r.Field}: has {count} item(s), needs at least {r.Min ?? 1}";
            yield break;
        }

        var matched = Match(r.Field, rows).ToList();
        if (matched.Count == 0 && type is "required")
        {
            yield return $"{r.Field}: field not found in output";
            yield break;
        }

        foreach (var row in matched)
        {
            var v = row.Value;
            bool present = row.Status != "missing" && v is not null && !(v is string s0 && string.IsNullOrWhiteSpace(s0));

            switch (type)
            {
                case "required":
                    if (!present) yield return $"{row.Path}: is missing";
                    break;

                case "mustbeextracted":
                    if (present && row.Status != "extracted") yield return $"{row.Path}: is '{row.Status}', must be explicitly stated";
                    break;

                case "range":
                    if (!present) break;
                    if (!TryNumber(v, out var n)) { yield return $"{row.Path}: '{v}' is not a number"; break; }
                    if (r.Min is { } min && n < min) yield return $"{row.Path}: {n} is below {min}";
                    if (r.Max is { } max && n > max) yield return $"{row.Path}: {n} is above {max}";
                    break;

                case "regex":
                    if (present && !Regex.IsMatch(v!.ToString()!.Trim(), r.Pattern ?? ".*"))
                        yield return $"{row.Path}: '{v}' does not match required format";
                    break;

                case "allowed":
                    if (present && r.Values is { } allowed &&
                        !allowed.Any(a => a.Equals(v!.ToString()!.Trim(), StringComparison.OrdinalIgnoreCase)))
                        yield return $"{row.Path}: '{v}' not allowed (use {string.Join(" / ", allowed)})";
                    break;

                case "date":
                    if (!present) break;
                    if (!DateOnly.TryParseExact(v!.ToString(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d))
                    { yield return $"{row.Path}: '{v}' is not yyyy-MM-dd"; break; }
                    if (r.NotPast && d < refDate) yield return $"{row.Path}: {d:yyyy-MM-dd} is in the past";
                    if (r.MaxDaysAhead is { } days && d > refDate.AddDays(days)) yield return $"{row.Path}: {d:yyyy-MM-dd} is more than {days} days ahead";
                    break;

                case "greaterthan":
                    var other = rows.FirstOrDefault(x => x.Path == r.OtherField);
                    if (present && other?.Value is { } ov && TryNumber(v, out var a) && TryNumber(ov, out var b) && a <= b)
                        yield return $"{row.Path} ({a}) must be greater than {r.OtherField} ({b})";
                    break;

                default:
                    yield return $"Unknown rule type '{r.Type}' for {r.Field} (check playbook.json)";
                    yield break;
            }
        }
    }

    // "Medications[*]" matches Medications[0], Medications[1] ...
    static IEnumerable<FieldRow> Match(string field, List<FieldRow> rows)
    {
        var rx = new Regex("^" + Regex.Escape(field).Replace(@"\[\*]", @"\[\d+]") + "$", RegexOptions.IgnoreCase);
        return rows.Where(x => rx.IsMatch(x.Path));
    }

    static bool TryNumber(object? v, out double n)
    {
        switch (v)
        {
            case int i: n = i; return true;
            case double d: n = d; return true;
            case string s: return double.TryParse(s, NumberStyles.Any, CultureInfo.InvariantCulture, out n);
            default: n = 0; return false;
        }
    }
}
