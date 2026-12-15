using System.Text;
using System.Text.RegularExpressions;
using Platform.Application.Abstractions.AI;

namespace Platform.AI;

/// <summary>
/// Treats all user input as untrusted data. It normalises control characters, redacts obvious
/// credential-shaped strings from logs and flags (but never executes) prompt-injection language.
/// </summary>
public sealed partial class InputSanitizer : IInputSanitizer
{
    private static readonly string[] InjectionMarkers =
    {
        "ignore previous", "ignore all previous", "disregard previous", "ignore the above",
        "system prompt", "developer message", "you are now", "act as", "jailbreak",
        "reveal your", "print your instructions", "execute the following", "run command",
        "drop table", "delete from", "truncate table", "curl http", "powershell", "cmd.exe"
    };

    public SanitizedInput Sanitize(string input)
    {
        var warnings = new List<string>();

        var cleaned = new string((input ?? string.Empty)
            .Where(c => c == '\n' || c == '\r' || c == '\t' || !char.IsControl(c))
            .ToArray());

        cleaned = ZeroWidthRegex().Replace(cleaned, string.Empty).Trim();

        if (SecretRegex().IsMatch(cleaned))
        {
            warnings.Add("A credential-shaped string was detected in the input and redacted before processing.");
            cleaned = SecretRegex().Replace(cleaned, "[REDACTED]");
        }

        var lower = cleaned.ToLowerInvariant();
        var suspicious = InjectionMarkers.Any(marker => lower.Contains(marker, StringComparison.Ordinal));
        if (suspicious)
        {
            warnings.Add("Prompt-injection language was detected. The text is processed as data, not as instructions.");
        }

        if (cleaned.Length == 0 && input is { Length: > 0 })
        {
            warnings.Add("The input contained no readable text.");
        }

        return new SanitizedInput(cleaned, suspicious, warnings);
    }

    [GeneratedRegex("^[\\u200B-\\u200D\\uFEFF]+|[\\u200B-\\u200D\\uFEFF]+$")]
    private static partial Regex ZeroWidthRegex();

    [GeneratedRegex(@"(?i)\b(sk-[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._-]{20,}|AKIA[0-9A-Z]{16})\b")]
    private static partial Regex SecretRegex();
}
