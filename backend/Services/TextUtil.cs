using System.Globalization;
using System.Text.RegularExpressions;

namespace Backend.Services;

/// <summary>Small natural-language helpers (dates, times, names) shared by the tools and the Mock LLM.</summary>
public static class TextUtil
{
    private const RegexOptions IC = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;
    private const string Months = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
    private static readonly string[] MonthKeys = { "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec" };

    private static readonly Regex Iso = new(@"\b(\d{4})-(\d{1,2})-(\d{1,2})\b", IC);
    private static readonly Regex DayMonth = new($@"\b(\d{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?({Months})\b(?:,?\s*(\d{{4}}))?", IC);
    private static readonly Regex MonthDay = new($@"\b({Months})\s+(\d{{1,2}})(?:st|nd|rd|th)?\b(?:,?\s*(\d{{4}}))?", IC);
    private static readonly Regex Relative = new(@"\b(day after tomorrow|tomorrow|today)\b", IC);
    private static readonly Regex Weekday = new(@"\b(?:(?:next|this|coming|on)\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b", IC);
    private static readonly Regex TimeRx = new(
        @"(?<![\d:])(?:(?<h>\d{1,2}):(?<m>\d{2})(?:\s*(?<ap>[ap])\.?m\.?)?|(?<h2>\d{1,2})\s*(?<ap2>[ap])\.?m\.?|(?<noon>noon))(?![\w:])", IC);

    public static string Cleanup(string s) => Regex.Replace(s, @"\s{2,}", " ").Trim(' ', ',', ';', '.', '-');

    // ---------- dates ----------
    public static bool TryFindDate(string text, DateTime today, out DateTime date, out string remaining)
    {
        date = default; remaining = text;
        Match m;
        if ((m = Iso.Match(text)).Success &&
            TryMake(int.Parse(m.Groups[1].Value), int.Parse(m.Groups[2].Value), int.Parse(m.Groups[3].Value), out date)) { { remaining = Without(text, m); return true; } }
        if ((m = DayMonth.Match(text)).Success && MakeFromMonthName(m.Groups[2].Value, m.Groups[1].Value, m.Groups[3].Value, today, out date)) { remaining = Without(text, m); return true; }
        if ((m = MonthDay.Match(text)).Success && MakeFromMonthName(m.Groups[1].Value, m.Groups[2].Value, m.Groups[3].Value, today, out date)) { remaining = Without(text, m); return true; }
        if ((m = Relative.Match(text)).Success)
        {
            var w = m.Groups[1].Value.ToLowerInvariant();
            date = w == "today" ? today.Date : w == "tomorrow" ? today.Date.AddDays(1) : today.Date.AddDays(2);
            { remaining = Without(text, m); return true; }
        }
        if ((m = Weekday.Match(text)).Success)
        {
            var target = Enum.Parse<DayOfWeek>(m.Groups[1].Value, true);
            var diff = ((int)target - (int)today.DayOfWeek + 7) % 7;
            if (diff == 0) diff = 7; // "Friday" said on a Friday means next week
            date = today.Date.AddDays(diff);
            { remaining = Without(text, m); return true; }
        }
        return false;

    }

    private static string Without(string text, Match m) => Cleanup(text.Remove(m.Index, m.Length));

    public static DateTime? ParseDate(string? s, DateTime today)
    {
        if (string.IsNullOrWhiteSpace(s)) return null;
        if (TryFindDate(s, today, out var d, out _)) return d;
        if (s.Any(char.IsDigit) && DateTime.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.None, out var p)) return p.Date;
        return null;
    }

    private static bool MakeFromMonthName(string monthTok, string dayTok, string yearTok, DateTime today, out DateTime date)
    {
        date = default;
        var mi = Array.IndexOf(MonthKeys, monthTok[..3].ToLowerInvariant()) + 1;
        if (mi == 0 || !int.TryParse(dayTok, out var day)) return false;
        var explicitYear = int.TryParse(yearTok, out var year);
        if (!explicitYear) year = today.Year;
        if (!TryMake(year, mi, day, out date)) return false;
        if (!explicitYear && date < today.Date && TryMake(year + 1, mi, day, out var next)) date = next;
        return true;
    }

    private static bool TryMake(int y, int m, int d, out DateTime date)
    {
        try { date = new DateTime(y, m, d); return true; }
        catch { date = default; return false; }
    }

    // ---------- times ----------
    public static string? NormTime(string? s)
    {
        if (string.IsNullOrWhiteSpace(s)) return null;
        return TryFindTime(s, out var t, out _) ? t : null;
    }

    public static bool TryFindTime(string text, out string time, out string remaining)
    {
        time = ""; remaining = text;
        var m = TimeRx.Match(text);
        if (!m.Success) return false;
        int h, min = 0; string ap;
        if (m.Groups["noon"].Success) { h = 12; ap = ""; }
        else if (m.Groups["h"].Success) { h = int.Parse(m.Groups["h"].Value); min = int.Parse(m.Groups["m"].Value); ap = m.Groups["ap"].Value.ToLowerInvariant(); }
        else { h = int.Parse(m.Groups["h2"].Value); ap = m.Groups["ap2"].Value.ToLowerInvariant(); }
        if (ap == "p" && h < 12) h += 12;
        if (ap == "a" && h == 12) h = 0;
        if (h > 23 || min > 59) return false;
        time = $"{h:00}:{min:00}";
        remaining = Cleanup(text.Remove(m.Index, m.Length));
        return true;
    }

    // ---------- names ----------
    private const string NotName = @"(?!(?:and|i|we|want|need|would|like|to|for|on|at|please|can|with|from|book|order|a|an|the|my)\b)";
    private static readonly Regex StrongName = new(
        $@"\b(?:my name is|name is|name:|call me)\s+({NotName}[a-z][a-z.'\-]*(?:\s+{NotName}[a-z][a-z.'\-]*){{0,2}})", IC);
    private static readonly Regex WeakName = new(
        @"\b(?:[Ii] am|[Ii]'m|[Tt]his is)\s+([A-Z][a-zA-Z.'\-]*(?:\s+[A-Z][a-zA-Z.'\-]*){0,2})");

    public static string? FindName(string text, out string remaining)
    {
        remaining = text;
        var m = StrongName.Match(text);
        if (!m.Success) m = WeakName.Match(text);
        if (!m.Success) return null;
        remaining = Cleanup(text.Remove(m.Index, m.Length));
        return Capitalize(m.Groups[1].Value);
    }

    public static string Capitalize(string s) =>
        string.Join(' ', s.Split(' ', StringSplitOptions.RemoveEmptyEntries)
            .Select(w => char.ToUpperInvariant(w[0]) + w[1..]));

    public static string Pretty(DateTime d) => d.ToString("dddd, MMM d yyyy", CultureInfo.InvariantCulture);
}
