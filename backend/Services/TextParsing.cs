using System.Globalization;
using System.Text.RegularExpressions;

namespace Backend.Services;

/// <summary>Small natural-language date/time helpers (used by tools and the mock LLM).</summary>
public static partial class TextParsing
{
    static readonly string[] Days = { "sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday" };

    public static DateOnly? ParseDate(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        var t = text.ToLowerInvariant();
        var today = DateOnly.FromDateTime(DateTime.Today);

        var iso = IsoDate().Match(t);
        if (iso.Success && DateOnly.TryParseExact(iso.Value, "yyyy-MM-dd", out var d)) return d;

        if (t.Contains("day after tomorrow")) return today.AddDays(2);
        if (t.Contains("tomorrow")) return today.AddDays(1);
        if (Regex.IsMatch(t, @"\btoday\b")) return today;

        for (var i = 0; i < 7; i++)
        {
            var m = Regex.Match(t, $@"\b(next |this )?{Days[i]}\b");
            if (!m.Success) continue;
            var diff = ((i - (int)today.DayOfWeek) + 7) % 7;
            if (diff == 0) diff = 7;
            if (m.Groups[1].Value == "next " && diff < 7 && (int)today.DayOfWeek != i) diff += 7;
            return today.AddDays(diff);
        }

        var md = Regex.Match(t, @"\b(?:(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?)\b");
        if (md.Success)
        {
            var day = int.Parse(md.Groups[1].Success ? md.Groups[1].Value : md.Groups[4].Value);
            var mon = (md.Groups[2].Success ? md.Groups[2].Value : md.Groups[3].Value);
            var month = DateTime.ParseExact(mon, "MMM", CultureInfo.InvariantCulture).Month;
            try
            {
                var date = new DateOnly(today.Year, month, day);
                if (date < today) date = date.AddYears(1);
                return date;
            }
            catch { return null; }
        }
        return null;
    }

    /// <summary>Parses "10 AM", "10:30pm", "14:30", "at 10".</summary>
    public static TimeOnly? ParseTime(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        var t = text.ToLowerInvariant();

        var m = Regex.Match(t, @"\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)");
        if (m.Success)
        {
            var h = int.Parse(m.Groups[1].Value) % 12;
            if (m.Groups[3].Value.StartsWith('p')) h += 12;
            return Make(h, m.Groups[2].Success ? int.Parse(m.Groups[2].Value) : 0);
        }
        m = Regex.Match(t, @"\b([01]?\d|2[0-3]):([0-5]\d)\b");
        if (m.Success) return Make(int.Parse(m.Groups[1].Value), int.Parse(m.Groups[2].Value));

        m = Regex.Match(t, @"\bat (\d{1,2})\b");
        if (m.Success)
        {
            var h = int.Parse(m.Groups[1].Value);
            if (h >= 1 && h <= 6) h += 12; // "at 3" => 3 PM for business hours
            return Make(h, 0);
        }
        return null;

        static TimeOnly? Make(int h, int min) => h is >= 0 and <= 23 ? new TimeOnly(h, min) : null;
    }

    /// <summary>Returns the literal date phrase found in the text ("tomorrow", "next friday", "15 dec", "2026-12-20"), if any.</summary>
    public static string? DateToken(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        var m = Regex.Match(text, @"\d{4}-\d{2}-\d{2}|day after tomorrow|tomorrow|\btoday\b|(?:next |this )?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?", RegexOptions.IgnoreCase);
        return m.Success ? m.Value : null;
    }

    [GeneratedRegex(@"\d{4}-\d{2}-\d{2}")]
    private static partial Regex IsoDate();
}
