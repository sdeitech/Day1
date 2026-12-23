using System.Globalization;
using System.Text.RegularExpressions;

namespace Backend.Extraction;

/// <summary>Schema and business checks. They never "fix" a doubtful value: they flag it so the transaction gate stops it.</summary>
public static class Validator
{
    public static List<Issue> Check(SchemaDef schema, List<ExtractedField> fields, DateTime today, double minConfidence)
    {
        var f = fields.ToDictionary(x => x.Name);
        foreach (var def in schema.Fields)
        {
            var x = f[def.Name];
            if (string.IsNullOrWhiteSpace(x.Value)) { x.Status = "Missing"; continue; }
            var v = x.Value!.Trim();
            switch (def.Type)
            {
                case "date": CheckDate(x, v, today, def.Name is "prescriptionDate" or "patientDob"); break;
                case "int": if (!int.TryParse(v, out var n) || n <= 0 || n > 1000) Bad(x, "Must be a whole number from 1 to 1000"); break;
                case "money":
                    if (!decimal.TryParse(v, NumberStyles.Number, CultureInfo.InvariantCulture, out var m) || m <= 0) Bad(x, "Must be a positive amount");
                    else x.Value = m.ToString("0.##", CultureInfo.InvariantCulture);
                    break;
                case "currency":
                    var code = v.ToUpperInvariant() switch { "£" => "GBP", "$" => "USD", "€" => "EUR", "₹" => "INR", var c => c };
                    if (code is "GBP" or "USD" or "EUR" or "INR") x.Value = code; else Bad(x, "Unknown currency");
                    break;
                case "strength": if (!Regex.IsMatch(v, @"^\d+(\.\d+)? ?(mg|mcg|g|ml|units)$", RegexOptions.IgnoreCase)) Bad(x, "Strength needs a number and a unit"); break;
                case "regno": if (!Regex.IsMatch(v, @"^\d{7}$")) Bad(x, "Registration number must be 7 digits"); break;
            }
        }

        // cross-field rules
        if (schema.Domain == "ess" && Date(f["effectiveDate"]) is { } from && Date(f["expiryDate"]) is { } to && to <= from)
            Bad(f["expiryDate"], "Expiry date is not after the effective date");
        if (schema.Domain == "hss" && f["quantity"].Status == "Extracted" && Expected(f, out var expected) && int.Parse(f["quantity"].Value!) != expected)
            Bad(f["quantity"], $"Does not match the dose: {expected} expected from frequency x duration");

        var issues = new List<Issue>();
        foreach (var x in fields)
        {
            if (x.Status == "Missing") { if (x.Required) issues.Add(new(x.Name, "error", $"{x.Label}: mandatory field is missing")); }
            else if (x.Status == "Extracted" && x.Required && x.Confidence < minConfidence)
                issues.Add(new(x.Name, "flag", $"{x.Label}: low confidence ({x.Confidence:P0}, needs {minConfidence:P0})"));
            else if (x.Status is "Invalid") issues.Add(new(x.Name, "error", $"{x.Label}: {x.Note}"));
            else if (x.Status is "Ambiguous" or "Inferred") issues.Add(new(x.Name, "flag", $"{x.Label}: {x.Note}"));
        }
        return issues;
    }

    static bool Expected(Dictionary<string, ExtractedField> f, out int expected)
    {
        expected = 0;
        int perDay = f["frequency"].Value?.ToLowerInvariant() switch
        { var s when s == null => 0, var s when s.StartsWith("once") || s == "at night" => 1, var s when s.StartsWith("twice") => 2, var s when s.StartsWith("three") => 3, var s when s.StartsWith("four") => 4, _ => 0 };
        if (perDay == 0 || !int.TryParse(f["durationDays"].Value, out var days)) return false;
        expected = perDay * days;
        return true;
    }

    static void Bad(ExtractedField x, string why) { x.Status = "Invalid"; x.Note = why; }

    static DateTime? Date(ExtractedField x) =>
        x.Status is "Extracted" or "Verified" && DateTime.TryParseExact(x.Value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;

    /// <summary>A date is accepted only when it can be read one way. 030426 could be 3 April or 4 March, so it is flagged.</summary>
    static void CheckDate(ExtractedField x, string v, DateTime today, bool mustBePast)
    {
        DateTime date;
        var m = Regex.Match(v, @"^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2}|\d{4})$");
        if (!m.Success) m = Regex.Match(v, @"^(\d{2})(\d{2})(\d{2})$");
        if (m.Success)
        {
            int a = int.Parse(m.Groups[1].Value), b = int.Parse(m.Groups[2].Value), y = int.Parse(m.Groups[3].Value);
            if (y < 100) y += 2000;
            var dm = Make(y, b, a); var md = Make(y, a, b);
            if (dm != null && md != null && dm != md)
            {
                x.Status = "Ambiguous";
                x.Note = $"'{v}' can be read as {dm:d MMMM yyyy} (DD/MM) or {md:d MMMM yyyy} (MM/DD). A person must confirm it.";
                return;
            }
            if ((dm ?? md) is not { } only) { Bad(x, $"'{v}' is not a real date"); return; }
            date = only;
        }
        else if (!DateTime.TryParseExact(v, new[] { "yyyy-MM-dd", "d MMMM yyyy", "d MMM yyyy" }, CultureInfo.InvariantCulture, DateTimeStyles.None, out date))
        { Bad(x, $"'{v}' is not a date"); return; }

        if (mustBePast && date > today) { Bad(x, "Date is in the future"); return; }
        x.Value = date.ToString("yyyy-MM-dd");
    }

    static DateTime? Make(int y, int month, int day) =>
        month is >= 1 and <= 12 && day >= 1 && day <= DateTime.DaysInMonth(y, month) ? new DateTime(y, month, day) : null;
}
