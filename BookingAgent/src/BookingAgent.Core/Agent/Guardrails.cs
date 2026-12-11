using System.Text.RegularExpressions;

namespace BookingAgent.Core.Agent;

// Deterministic guardrails. They run in code, outside the model, so they still hold when the model
// misbehaves, is manipulated by user text, or simply makes a mistake. The system prompt repeats these
// rules but is never the only line of defence.

/// <summary>Cleans user text before it reaches the model.</summary>
public static partial class InputSanitizer
{
    // Zero-width characters and bidirectional overrides are used to hide or reorder text.
    [GeneratedRegex(@"[​-‏‪-‮⁠-⁤⁦-⁩﻿]")]
    private static partial Regex InvisibleFormatting();

    public static string Clean(string? text)
    {
        if (string.IsNullOrEmpty(text)) return "";
        var noInvisible = InvisibleFormatting().Replace(text, "");
        var chars = noInvisible.Where(c => !char.IsControl(c) || c is '\n' or '\r' or '\t').ToArray();
        return new string(chars).Trim();
    }
}

/// <summary>
/// High-recall screen for emergency wording (English and Arabic). When it matches, the model is NOT called and
/// nothing is booked: the user gets emergency guidance first. False positives are acceptable here; a missed
/// emergency is not. The model is also told to handle emergencies the patterns do not catch.
/// </summary>
public sealed partial class EmergencyGuardrail
{
    public const string Response =
        "This could be a medical emergency. Please call your local emergency number now (for example 911, 999 or 112) " +
        "or go to the nearest emergency department. If someone is with you, ask them to stay with you and help. " +
        "If you are thinking about harming yourself, contact emergency services or a crisis line immediately. " +
        "I can't diagnose or give treatment advice, and I have not booked anything. " +
        "If this is not an emergency, tell me what you need and I'll help with booking.";

    private static readonly Regex[] Patterns =
    [
        Rx(@"\bchest\s+(pain|pressure|tightness)\b"),
        Rx(@"\b(can'?t|cannot|can\s+not|unable\s+to|trouble|difficulty|struggling\s+to|hard\s+to)\s+breath(e|ing)\b"),
        Rx(@"\bshort(ness)?\s+of\s+breath\b"),
        Rx(@"\b(not|stopped)\s+breathing\b"),
        Rx(@"\bheart\s+attack\b"),
        Rx(@"\b(having|had|think\s+(i'?m|he'?s|she'?s)\s+having)\s+a\s+stroke\b|\bstroke\s+symptoms?\b"),
        Rx(@"\bface\s+(is\s+)?(drooping|numb)\b|\bslurred\s+speech\b"),
        Rx(@"\b(seizure|convulsion|overdos(e|ed|ing)|anaphyla\w*|choking)\b"),
        Rx(@"\b(unconscious|unresponsive|passed\s+out|collapsed)\b"),
        Rx(@"\b(severe|heavy|uncontrol\w*)\s+(bleeding|blood\s+loss)\b|\bbleeding\s+(heavily|a\s+lot|won'?t\s+stop)\b|\bcoughing\s+(up\s+)?blood\b"),
        Rx(@"\bsuicid\w*|\bkill\s+(myself|me)\b|\bend\s+my\s+life\b|\bwant\s+to\s+die\b|\bself[\s-]?harm\b|\bhurt\s+myself\b"),
        // Arabic
        Rx(@"ألم\s+(في\s+)?الصدر|ضيق\s+(في\s+)?التنفس|صعوبة\s+(في\s+)?التنفس|لا\s+أستطيع\s+التنفس|لا\s+يستطيع\s+التنفس"),
        Rx(@"نوبة\s+قلبية|سكتة|جلطة|فقدان\s+الوعي|فاقد\s+الوعي|أغمي\s+عليه|نزيف\s+شديد|نوبة\s+صرع"),
        Rx(@"أريد\s+أن\s+أموت|أنتحر|انتحار|أؤذي\s+نفسي"),
    ];

    private static Regex Rx(string pattern)
        => new(pattern, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled, TimeSpan.FromMilliseconds(100));

    public bool IsEmergency(string text)
    {
        try
        {
            return Patterns.Any(p => p.IsMatch(text));
        }
        catch (RegexMatchTimeoutException)
        {
            return true; // fail safe: if we cannot tell, treat it as an emergency
        }
    }
}

/// <summary>
/// Stops the assistant from telling the user something happened that the tools never confirmed:
/// invented booking/order references, or "your appointment is booked" with no successful tool result.
/// </summary>
public sealed partial class OutputGuardrail
{
    public const string SafeReplacement =
        "I can't confirm that anything has been booked or ordered yet. A booking or order is only final after you approve " +
        "the confirmation card and I receive the result. Would you like me to continue with your request?";

    [GeneratedRegex(@"\b(?:APT|ORD)-[0-9A-F]{8}\b")]
    private static partial Regex Reference();

    [GeneratedRegex("\"status\":\"(?:CONFIRMED|PLACED|Confirmed|Placed)\"")]
    private static partial Regex SuccessStatus();

    private static readonly Regex[] CompletionClaims =
    [
        new(@"\b(?:has|have|had)\s+been\s+(?:successfully\s+)?(?:booked|confirmed|placed|ordered|scheduled|reserved)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant),
        new(@"\bI(?:'ve|\s+have)\s+(?:successfully\s+)?(?:booked|ordered|placed|scheduled|reserved)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant),
        new(@"\b(?:appointment|booking|order)\s+(?:is|was)\s+(?:now\s+|successfully\s+)?(?:booked|confirmed|placed|scheduled)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant),
        new(@"\b(?:successfully|now)\s+(?:booked|ordered|placed)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant),
    ];

    /// <summary>Returns a reason when <paramref name="text"/> is not backed by tool results in <paramref name="history"/>.</summary>
    public string? FindViolation(string text, IEnumerable<AiMessage> history)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;

        var results = string.Join("\n", history
            .SelectMany(m => m.Blocks)
            .Where(b => b.Kind == AiBlockKind.ToolResult && !b.IsError && b.Text is not null)
            .Select(b => b.Text));

        foreach (Match reference in Reference().Matches(text))
        {
            if (!results.Contains(reference.Value, StringComparison.Ordinal))
                return $"unknown reference {reference.Value}";
        }

        if (CompletionClaims.Any(c => c.IsMatch(text)) && !SuccessStatus().IsMatch(results))
            return "completion claimed without a successful tool result";

        return null;
    }
}
