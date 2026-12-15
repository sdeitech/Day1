using System.Globalization;
using System.Text.RegularExpressions;

namespace Platform.AI.Mock;

internal sealed record ParsedDate(DateOnly? Date, bool Inferred, string? Warning);

/// <summary>
/// Parses only dates that are explicitly written or expressed as an unambiguous relative phrase.
/// Numeric ambiguity is flagged rather than silently resolved.
/// </summary>
internal static class DateParser
{
    private static readonly string[] MonthFormats =
    {
        "d MMMM yyyy", "d MMM yyyy", "d MMMM", "d MMM",
        "MMMM d yyyy", "MMM d yyyy", "MMMM d", "MMM d",
        "yyyy-MM-dd", "yyyy/MM/dd"
    };

    public static ParsedDate Parse(string? phrase, DateOnly today)
    {
        if (string.IsNullOrWhiteSpace(phrase))
        {
            return new ParsedDate(null, false, null);
        }

        var text = phrase.Trim().TrimEnd('.', ',', ';');
        var lower = text.ToLowerInvariant();

        if (lower is "today")
        {
            return new ParsedDate(today, true, "Relative date 'today' was resolved using the server date.");
        }

        if (lower is "tomorrow")
        {
            return new ParsedDate(today.AddDays(1), true, "Relative date 'tomorrow' was resolved using the server date.");
        }

        if (lower.Contains("day after tomorrow", StringComparison.Ordinal))
        {
            return new ParsedDate(today.AddDays(2), true,
                "Relative date 'day after tomorrow' was resolved using the server date.");
        }

        var relative = Regex.Match(text,
            @"(?:in|after|within)\s+(\d{1,3})\s*(day|days|week|weeks|month|months|year|years)",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        if (relative.Success)
        {
            var amount = int.Parse(relative.Groups[1].Value, CultureInfo.InvariantCulture);
            var unit = relative.Groups[2].Value.ToLowerInvariant();
            var date = unit.StartsWith("day", StringComparison.Ordinal) ? today.AddDays(amount)
                : unit.StartsWith("week", StringComparison.Ordinal) ? today.AddDays(amount * 7)
                : unit.StartsWith("month", StringComparison.Ordinal) ? today.AddMonths(amount)
                : today.AddYears(amount);
            return new ParsedDate(date, true,
                $"Relative date '{relative.Value}' was resolved using the server date.");
        }

        if (lower.Contains("next week", StringComparison.Ordinal))
        {
            return new ParsedDate(today.AddDays(7), true, "Relative date 'next week' was resolved using the server date.");
        }

        if (lower.Contains("next month", StringComparison.Ordinal))
        {
            return new ParsedDate(today.AddMonths(1), true,
                "Relative date 'next month' was resolved using the server date.");
        }

        var weekday = Regex.Match(text, @"\bnext\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        if (weekday.Success &&
            Enum.TryParse<DayOfWeek>(weekday.Groups[1].Value, true, out var target))
        {
            var delta = ((int)target - (int)today.DayOfWeek + 7) % 7;
            if (delta == 0)
            {
                delta = 7;
            }

            return new ParsedDate(today.AddDays(delta), true,
                $"Relative weekday '{weekday.Value}' was resolved using the server date.");
        }

        var iso = Regex.Match(text, @"\b(\d{4})-(\d{2})-(\d{2})\b");
        if (iso.Success &&
            DateOnly.TryParseExact(iso.Value, "yyyy-MM-dd", CultureInfo.InvariantCulture,
                DateTimeStyles.None, out var isoDate))
        {
            return new ParsedDate(isoDate, false, null);
        }

        var numeric = Regex.Match(text, @"\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b");
        if (numeric.Success)
        {
            var first = int.Parse(numeric.Groups[1].Value, CultureInfo.InvariantCulture);
            var second = int.Parse(numeric.Groups[2].Value, CultureInfo.InvariantCulture);
            var yearRaw = numeric.Groups[3].Value;
            var year = yearRaw.Length == 2 ? 2000 + int.Parse(yearRaw, CultureInfo.InvariantCulture)
                : int.Parse(yearRaw, CultureInfo.InvariantCulture);
            if (first is >= 1 and <= 31 && second is >= 1 and <= 12)
            {
                var ambiguous = first <= 12;
                try
                {
                    var date = new DateOnly(year, second, first);
                    return new ParsedDate(date, ambiguous,
                        ambiguous
                            ? $"Date '{numeric.Value}' is ambiguous; it was interpreted as dd/MM/yyyy. Confirm it."
                            : null);
                }
                catch (ArgumentOutOfRangeException)
                {
                    return new ParsedDate(null, false, $"Date '{numeric.Value}' is not a valid calendar date.");
                }
            }
        }

        foreach (var format in MonthFormats)
        {
            if (DateTime.TryParseExact(text, format, CultureInfo.InvariantCulture, DateTimeStyles.None,
                    out var parsed))
            {
                var hasYear = Regex.IsMatch(text, @"\b\d{4}\b");
                var date = DateOnly.FromDateTime(parsed);
                if (!hasYear && date < today)
                {
                    date = date.AddYears(1);
                }

                return new ParsedDate(date, !hasYear,
                    hasYear ? null : "The year was not stated; the next occurrence of that date was assumed. Confirm it.");
            }
        }

        // Try a date anywhere inside the phrase (for example "follow up on 22 December 2026").
        foreach (var format in MonthFormats)
        {
            var match = Regex.Match(text, @"\b(" + FormatToPattern(format) + @")\b",
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
            if (!match.Success)
            {
                continue;
            }

            if (DateTime.TryParseExact(match.Value, format, CultureInfo.InvariantCulture, DateTimeStyles.None,
                    out var parsed))
            {
                var hasYear = Regex.IsMatch(match.Value, @"\b\d{4}\b");
                var date = DateOnly.FromDateTime(parsed);
                if (!hasYear && date < today)
                {
                    date = date.AddYears(1);
                }

                return new ParsedDate(date, !hasYear,
                    hasYear ? null : "The year was not stated; the next occurrence of that date was assumed. Confirm it.");
            }
        }

        return new ParsedDate(null, false, null);
    }

    private static string FormatToPattern(string format) => format
        .Replace("yyyy", @"\d{4}")
        .Replace("MMMM", "[A-Za-z]+")
        .Replace("MMM", "[A-Za-z]+")
        .Replace("MM", @"\d{1,2}")
        .Replace("dd", @"\d{1,2}")
        .Replace("d", @"\d{1,2}")
        .Replace(" ", @"\s+");
}
