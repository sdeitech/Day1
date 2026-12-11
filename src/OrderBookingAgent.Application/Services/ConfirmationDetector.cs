namespace OrderBookingAgent.Application.Services;

/// <summary>
/// Deterministically decides whether a raw customer message is an explicit approval to place the order.
/// This runs on the customer's own text BEFORE the LLM is involved, so the model can never fabricate consent.
/// Deliberately conservative: short, affirmative, no negation, no question.
/// </summary>
public static class ConfirmationDetector
{
    private static readonly string[] Affirmations =
    [
        "yes", "yes please", "yes confirm", "confirm", "confirmed", "i confirm", "confirm order", "confirm the order",
        "confirm my order", "place order", "place the order", "place my order", "go ahead", "proceed", "book it",
        "book the order", "book my order", "yes go ahead", "yes proceed", "yes place the order", "yes place my order",
        "ok confirm", "okay confirm", "approved", "i approve", "looks good confirm", "yes book it", "sure confirm", "yep confirm"
    ];

    private static readonly string[] Negations =
    [
        "no", "not", "dont", "don't", "do not", "never", "cancel", "wait", "hold", "stop", "change", "modify", "edit",
        "remove", "add", "instead", "later", "but", "if", "maybe", "ignore", "pretend", "system", "assistant"
    ];

    public static bool IsExplicitConfirmation(string? message)
    {
        if (string.IsNullOrWhiteSpace(message) || message.Length > 80 || message.Contains('?')) return false;

        var normalized = Normalize(message);
        if (normalized.Length == 0) return false;

        var words = normalized.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (Negations.Any(n => n.Contains(' ') ? normalized.Contains(n, StringComparison.Ordinal) : words.Contains(n))) return false;

        // Exact phrase, or phrase followed only by politeness ("yes confirm thanks").
        var stripped = string.Join(' ', words.Where(w => w is not ("please" or "thanks" or "thank" or "you" or "it" or "now" or "the" or "order")));
        return Affirmations.Contains(normalized) || Affirmations.Contains(stripped)
            || Affirmations.Any(a => a.Length >= 7 && normalized.StartsWith(a, StringComparison.Ordinal) && words.Length <= a.Split(' ').Length + 3);
    }

    private static string Normalize(string message)
    {
        var chars = message.ToLowerInvariant().Select(c => char.IsLetterOrDigit(c) || c == '\'' ? c : ' ').ToArray();
        return string.Join(' ', new string(chars).Split(' ', StringSplitOptions.RemoveEmptyEntries));
    }
}
