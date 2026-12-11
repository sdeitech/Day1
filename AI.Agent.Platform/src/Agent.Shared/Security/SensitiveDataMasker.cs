using System.Text.RegularExpressions;

namespace Agent.Shared.Security;

/// <summary>
/// Masks personal data before it is written to logs, audit trails or tool execution logs.
/// This is defence in depth – sensitive values should not be logged in the first place.
/// </summary>
public static partial class SensitiveDataMasker
{
    private static readonly HashSet<string> SensitiveKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        "dateOfBirth", "dob", "phone", "phoneNumber", "email", "address", "addressLine1", "addressLine2",
        "postalCode", "zip", "firstName", "lastName", "fullName", "name", "verificationCode", "code",
        "password", "token", "apiKey", "cardNumber", "cvv", "ssn", "insuranceNumber", "memberId",
    };

    public static bool IsSensitiveKey(string key) => SensitiveKeys.Contains(key);

    public static string Mask(string? input)
    {
        if (string.IsNullOrEmpty(input)) return input ?? string.Empty;
        var result = CardRegex().Replace(input, "[CARD]");
        result = EmailRegex().Replace(result, "[EMAIL]");
        result = PhoneRegex().Replace(result, "[PHONE]");
        result = JsonSensitivePropertyRegex().Replace(result, m =>
            IsSensitiveKey(m.Groups["key"].Value) ? $"\"{m.Groups["key"].Value}\":\"***\"" : m.Value);
        return result;
    }

    public static string Truncate(string? value, int max = 2000) =>
        string.IsNullOrEmpty(value) ? string.Empty : value.Length <= max ? value : value[..max] + "…";

    [GeneratedRegex(@"\b(?:\d[ -]?){13,19}\b")]
    private static partial Regex CardRegex();

    [GeneratedRegex(@"[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}", RegexOptions.IgnoreCase)]
    private static partial Regex EmailRegex();

    [GeneratedRegex(@"(?<!\w)\+?\d[\d\s().-]{7,}\d(?!\w)")]
    private static partial Regex PhoneRegex();

    [GeneratedRegex("\"(?<key>[A-Za-z0-9_]+)\"\\s*:\\s*\"[^\"]*\"")]
    private static partial Regex JsonSensitivePropertyRegex();
}
