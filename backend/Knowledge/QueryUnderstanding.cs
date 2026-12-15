using System.Text.RegularExpressions;

namespace Backend.Knowledge;

public class ParsedQuery
{
    public string Raw { get; init; } = "";
    /// <summary>Query with the date phrase removed ("last six months") so it is not matched against documents.</summary>
    public string SearchText { get; init; } = "";
    public DateTime? From { get; init; }
    public string? RangeLabel { get; init; }
    public List<string> Parameters { get; init; } = new();
    public bool WantsLatest { get; init; }
    public bool CrossPatient { get; init; }
    public bool WantsHigh { get; init; }
    public string? Extreme { get; init; }      // HIGHEST | LOWEST
    public string Intent { get; init; } = "SEARCH_DOCUMENTS";
    public string ResponseType { get; init; } = "SUMMARY_WITH_REFERENCES";
}

/// <summary>Query Understanding step: deterministic parsing of intent, parameters, date range and response type.</summary>
public static class QueryParser
{
    private const RegexOptions IC = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;
    private static readonly Regex Range = new(@"\b(?:last|past|previous)\s+(\d+|a|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\s+(day|week|month|year)s?\b", IC);
    private static readonly Regex LastYear = new(@"\b(?:last|past)\s+year\b", IC);
    private static readonly string[] Words = { "a", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "twelve" };
    private static readonly int[] Nums = { 1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12 };

    private static readonly (string name, Regex rx)[] Params =
    {
        ("BloodPressure", new Regex(@"\b(bp|blood pressure)\b", IC)),
        ("Temperature", new Regex(@"\b(temp|temperature|fever)\b", IC)),
        ("Pulse", new Regex(@"\b(pulse|heart rate)\b", IC)),
        ("HbA1c", new Regex(@"\b(hba1c|a1c)\b", IC)),
        ("Glucose", new Regex(@"\b(glucose|blood sugar)\b", IC)),
        ("Weight", new Regex(@"\bweight\b", IC)),
    };

    public static ParsedQuery Parse(string raw, DateTime today)
    {
        var text = raw;
        DateTime? from = null; string? label = null;

        var m = Range.Match(text);
        if (m.Success)
        {
            var tok = m.Groups[1].Value.ToLowerInvariant();
            var n = int.TryParse(tok, out var parsed) ? parsed : Nums[Array.IndexOf(Words, tok)];
            var unit = m.Groups[2].Value.ToLowerInvariant();
            from = unit switch
            {
                "day" => today.AddDays(-n), "week" => today.AddDays(-7 * n),
                "month" => today.AddMonths(-n), _ => today.AddYears(-n)
            };
            label = $"LAST_{n}_{unit.ToUpperInvariant()}S";
            text = text.Remove(m.Index, m.Length);
        }
        else if ((m = LastYear.Match(text)).Success)
        {
            from = today.AddYears(-1); label = "LAST_1_YEARS"; text = text.Remove(m.Index, m.Length);
        }

        var ps = Params.Where(p => p.rx.IsMatch(raw)).Select(p => p.name).ToList();
        var latest = Regex.IsMatch(text, @"\b(latest|last|most recent|recent|current|newest)\b", IC);
        var cross = Regex.IsMatch(raw, @"\b(patients|every patient|which patients|any patient)\b", IC);
        var high = Regex.IsMatch(raw, @"\b(high|elevated|abnormal|hypertensive)\b", IC);
        string? extreme = Regex.IsMatch(raw, @"\b(highest|maximum|max)\b", IC) ? "HIGHEST"
                        : Regex.IsMatch(raw, @"\b(lowest|minimum|min)\b", IC) ? "LOWEST" : null;
        var compare = Regex.IsMatch(raw, @"\bcompar(e|ison)\b", IC);
        var summarize = Regex.IsMatch(raw, @"\bsummar", IC);

        var intent = ps.Any(p => p is "BloodPressure" or "Temperature" or "Pulse" or "Weight") ? "SEARCH_PATIENT_VITALS"
                   : ps.Any() ? "SEARCH_LAB_RESULTS"
                   : compare ? "COMPARE_READINGS"
                   : summarize ? "SUMMARIZE_RECORDS" : "SEARCH_DOCUMENTS";
        var response = compare ? "COMPARISON" : cross ? "LIST" : ps.Any() ? "SUMMARY_WITH_REFERENCES"
                     : summarize ? "SUMMARY_WITH_REFERENCES" : "SOURCES_WITH_EXCERPTS";

        return new ParsedQuery
        {
            Raw = raw, SearchText = text, From = from, RangeLabel = label, Parameters = ps, WantsLatest = latest,
            CrossPatient = cross, WantsHigh = high, Extreme = extreme, Intent = intent, ResponseType = response
        };
    }
}

public record Reading(string Parameter, string Display, double Num1, double? Num2, KbDocument Doc, string Line);

/// <summary>
/// Exact-value path: BP, temperature, pulse, HbA1c etc. are read with patterns from every authorized chunk in scope,
/// not from the top-K vector hits. Values are never inferred - only copied from document text.
/// </summary>
public static class ParameterExtractor
{
    private const RegexOptions IC = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;

    private static readonly Dictionary<string, Regex> Patterns = new()
    {
        ["BloodPressure"] = new(@"\b(?:BP|blood pressure)\b[^0-9\r\n]{0,15}(?<s>\d{2,3})\s*/\s*(?<d>\d{2,3})", IC),
        ["Temperature"] = new(@"\btemp(?:erature)?\b[^0-9\r\n]{0,15}(?<v>\d{2,3}(?:\.\d)?)\s*°?\s*(?<u>[FC])\b", IC),
        ["Pulse"] = new(@"\b(?:pulse|heart rate)\b[^0-9\r\n]{0,15}(?<v>\d{2,3})", IC),
        ["HbA1c"] = new(@"\b(?:HbA1c|A1c)\b[^0-9\r\n]{0,15}(?<v>\d{1,2}(?:\.\d)?)", IC),
        ["Glucose"] = new(@"\bglucose\b[^0-9\r\n]{0,15}(?<v>\d{2,3})", IC),
        ["Weight"] = new(@"\bweight\b[^0-9\r\n]{0,15}(?<v>\d{2,3}(?:\.\d)?)\s*(?<u>kg|lb)", IC),
    };

    public static string Label(string p) => p switch
    {
        "BloodPressure" => "Blood pressure", "HbA1c" => "HbA1c", _ => p
    };

    public static List<Reading> Extract(string parameter, IEnumerable<(KbDocument Doc, string Text)> chunks)
    {
        var res = new List<Reading>();
        if (!Patterns.TryGetValue(parameter, out var rx)) return res;
        var seen = new HashSet<string>();
        foreach (var (doc, text) in chunks)
        {
            foreach (Match m in rx.Matches(text))
            {
                string display; double n1; double? n2 = null;
                switch (parameter)
                {
                    case "BloodPressure":
                        n1 = double.Parse(m.Groups["s"].Value); n2 = double.Parse(m.Groups["d"].Value);
                        display = $"{m.Groups["s"].Value}/{m.Groups["d"].Value} mmHg"; break;
                    case "Temperature":
                        n1 = double.Parse(m.Groups["v"].Value, System.Globalization.CultureInfo.InvariantCulture);
                        display = $"{m.Groups["v"].Value} {m.Groups["u"].Value.ToUpperInvariant()}"; break;
                    case "Pulse":
                        n1 = double.Parse(m.Groups["v"].Value); display = $"{m.Groups["v"].Value} bpm"; break;
                    case "HbA1c":
                        n1 = double.Parse(m.Groups["v"].Value, System.Globalization.CultureInfo.InvariantCulture); display = $"{m.Groups["v"].Value} %"; break;
                    case "Glucose":
                        n1 = double.Parse(m.Groups["v"].Value); display = $"{m.Groups["v"].Value} mg/dL"; break;
                    default:
                        n1 = double.Parse(m.Groups["v"].Value, System.Globalization.CultureInfo.InvariantCulture);
                        display = $"{m.Groups["v"].Value} {m.Groups["u"].Value.ToLowerInvariant()}"; break;
                }
                if (!seen.Add($"{doc.Id}|{display}")) continue;
                res.Add(new Reading(parameter, display, n1, n2, doc, LineAround(text, m.Index)));
            }
        }
        return res;
    }

    private static string LineAround(string text, int index)
    {
        var start = text.LastIndexOf('\n', Math.Max(0, index - 1)) + 1;
        var end = text.IndexOf('\n', index);
        return text[start..(end < 0 ? text.Length : end)].Trim();
    }
}
