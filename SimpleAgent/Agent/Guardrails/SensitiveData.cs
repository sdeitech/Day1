using System.Text.RegularExpressions;

namespace SimpleAgent.Agent.Guardrails;

/// <summary>Detection/redaction of sensitive values, shared by input and output guardrails.</summary>
public static partial class SensitiveData
{
    [GeneratedRegex(@"\b(?:\d[ -]?){13,19}\b")]
    private static partial Regex CardCandidate();

    [GeneratedRegex(@"\b\d{3}-\d{2}-\d{4}\b")]
    public static partial Regex SsnLike();

    public static bool ContainsCardNumber(string text) =>
        CardCandidate().Matches(text).Any(m => Luhn(Digits(m.Value)));

    public static string Redact(string text)
    {
        text = CardCandidate().Replace(text, m => Luhn(Digits(m.Value)) ? "[redacted card number]" : m.Value);
        return SsnLike().Replace(text, "[redacted id]");
    }

    private static string Digits(string s) => new(s.Where(char.IsDigit).ToArray());

    private static bool Luhn(string digits)
    {
        if (digits.Length is < 13 or > 19) return false;
        int sum = 0;
        bool dbl = false;
        for (int i = digits.Length - 1; i >= 0; i--)
        {
            int d = digits[i] - '0';
            if (dbl) { d *= 2; if (d > 9) d -= 9; }
            sum += d;
            dbl = !dbl;
        }
        return sum % 10 == 0;
    }
}
