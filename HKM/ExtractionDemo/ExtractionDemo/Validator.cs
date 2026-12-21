using System.Collections;
using System.Text.RegularExpressions;

namespace ExtractionDemo;

public sealed record FieldRow(string Path, string Status, object? Value, int? Start, int? End, string? SourceText);

/// <summary>
/// The "contract" check. Anything that fails here is REJECTED (fail closed) — never auto-fixed.
/// </summary>
public static class Validator
{
    static readonly HashSet<string> AllowedStatus = ["extracted", "inferred", "missing"];

    // ── 1. Trace check: status rules + source span must exist in the transcript ──
    public static List<string> CheckTrace(object root, string transcript, List<FieldRow> rows)
    {
        var errors = new List<string>();
        Walk(root, "", transcript, errors, rows);
        return errors;
    }

    static void Walk(object? node, string path, string transcript, List<string> errors, List<FieldRow> rows)
    {
        if (node is null) { errors.Add($"{path}: field object is null"); return; }

        if (node is Traced t) { CheckField(t, path, transcript, errors, rows); return; }

        if (node is IEnumerable list and not string)
        {
            int i = 0;
            foreach (var item in list) Walk(item, $"{path}[{i++}]", transcript, errors, rows);
            return;
        }

        foreach (var p in node.GetType().GetProperties())
        {
            if (p.GetIndexParameters().Length > 0) continue;
            var type = p.PropertyType;
            bool ours = type.Namespace == typeof(Traced).Namespace
                        || (type.IsGenericType && type.GetGenericArguments()[0].Namespace == typeof(Traced).Namespace);
            if (!ours) continue;
            Walk(p.GetValue(node), path.Length == 0 ? p.Name : $"{path}.{p.Name}", transcript, errors, rows);
        }
    }

    static void CheckField(Traced f, string path, string transcript, List<string> errors, List<FieldRow> rows)
    {
        var status = f.Status?.Trim().ToLowerInvariant() ?? "";
        f.Status = status;
        f.Start = f.End = null;   // never trust positions from the model

        if (!AllowedStatus.Contains(status))
        {
            errors.Add($"{path}: invalid status '{status}'");
        }
        else if (status == "missing")
        {
            if (HasValue(f.RawValue)) errors.Add($"{path}: marked missing but has value '{f.RawValue}' (model guessed)");
            f.SourceText = null;
        }
        else // extracted | inferred
        {
            if (!HasValue(f.RawValue)) errors.Add($"{path}: marked {status} but value is empty");

            if (string.IsNullOrWhiteSpace(f.SourceText))
                errors.Add($"{path}: no source text — cannot trace where this came from");
            else if (FindSpan(transcript, f.SourceText) is { } span)
            {
                f.Start = span.Start;
                f.End = span.End;
                f.SourceText = transcript[span.Start..span.End]; // store the real text from the transcript
            }
            else
                errors.Add($"{path}: source text \"{f.SourceText}\" NOT found in transcript (possible hallucination)");
        }

        rows.Add(new FieldRow(path, status, f.RawValue, f.Start, f.End, f.SourceText));
    }

    static bool HasValue(object? v) => v switch
    {
        null => false,
        string s => !string.IsNullOrWhiteSpace(s),
        _ => true
    };

    /// Finds the quote in the transcript: exact (case-insensitive) first, then whitespace-tolerant.
    public static (int Start, int End)? FindSpan(string text, string quote)
    {
        quote = quote.Trim().Trim('"', '\'', '“', '”');
        if (quote.Length == 0) return null;

        int i = text.IndexOf(quote, StringComparison.OrdinalIgnoreCase);
        if (i >= 0) return (i, i + quote.Length);

        var words = Regex.Split(quote, @"\s+").Where(w => w.Length > 0).Select(Regex.Escape);
        var m = Regex.Match(text, string.Join(@"\s+", words), RegexOptions.IgnoreCase);
        return m.Success ? (m.Index, m.Index + m.Length) : null;
    }

    // Business rules now live in playbook.json (see Playbook.cs / RuleEngine).
}
