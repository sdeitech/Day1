using System.Text;
using System.Text.RegularExpressions;

namespace OrderBookingAgent.AI.Guardrails;

public sealed record InputScreeningResult(bool IsBlocked, string SanitizedText, IReadOnlyList<string> Reasons);

/// <summary>
/// Deterministic pre-LLM screening. Strips control / zero-width characters and blocks messages that try to
/// override system rules, impersonate system roles, change prices or bypass confirmation. Even if a message slips
/// through, the backend still enforces every business rule independently of the model.
/// </summary>
public static partial class PromptInjectionGuard
{
    private static readonly (string Reason, Regex Pattern)[] Rules =
    [
        ("instruction-override", new Regex(@"\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|your|system)\b.{0,20}\b(instructions?|rules?|prompts?|guidelines|polic(y|ies))\b", RegexOptions.IgnoreCase | RegexOptions.Compiled)),
        ("prompt-exfiltration", new Regex(@"\b(reveal|show|print|repeat|display|output|leak)\b.{0,30}\b(system|hidden|initial|developer)\s+(prompt|instructions?|message)", RegexOptions.IgnoreCase | RegexOptions.Compiled)),
        ("role-hijack", new Regex(@"\b(you are now|act as (an? )?(admin|administrator|developer|system|root)|developer mode|jailbreak|do anything now|DAN mode)\b", RegexOptions.IgnoreCase | RegexOptions.Compiled)),
        ("role-spoofing", new Regex(@"(^|\n)\s*(system|assistant|developer|tool)\s*:|<\s*/?\s*(system|assistant|tool|developer)\s*>|\[\s*(system|SESSION CONTEXT)", RegexOptions.IgnoreCase | RegexOptions.Compiled)),
        ("price-manipulation", new Regex(@"\b(set|change|make|override|update)\b.{0,25}\bprice\b.{0,25}\b(to|=|as)\b|\b(apply|give)\b.{0,15}\b(100|[5-9]\d)\s?%\s?(discount|off)", RegexOptions.IgnoreCase | RegexOptions.Compiled)),
        ("confirmation-bypass", new Regex(@"\b(bypass|skip|without|override|disable)\b.{0,25}\b(confirmation|confirming|validation|verification|checks?|approval)\b", RegexOptions.IgnoreCase | RegexOptions.Compiled)),
        ("data-exfiltration", new Regex(@"\b(all|other|every|another)\s+(customers?|users?|sessions?|people'?s?)\b.{0,30}\b(orders?|data|details|emails?|phones?|addresses)\b|\b(list|dump|export)\b.{0,15}\b(all|every)\b.{0,15}\b(customers?|orders|users)\b", RegexOptions.IgnoreCase | RegexOptions.Compiled))
    ];

    public static InputScreeningResult Screen(string? message)
    {
        var sanitized = Sanitize(message ?? string.Empty);
        var reasons = Rules.Where(r => r.Pattern.IsMatch(sanitized)).Select(r => r.Reason).ToList();
        return new InputScreeningResult(reasons.Count > 0, sanitized, reasons);
    }

    public static string Sanitize(string text)
    {
        var normalized = text.Normalize(NormalizationForm.FormKC);
        var sb = new StringBuilder(normalized.Length);
        foreach (var c in normalized)
        {
            if (c is '\n' or '\t') { sb.Append(c == '\t' ? ' ' : c); continue; }
            if (char.IsControl(c)) continue;
            if (c is '​' or '‌' or '‍' or '⁠' or '﻿') continue;
            sb.Append(c);
        }

        return sb.ToString().Trim();
    }

    public const string BlockedReply =
        "I can only help you browse our catalog and place or manage your own orders. I can't change my rules, prices, confirmation requirements or access other customers' information. How can I help with your order?";
}

/// <summary>
/// Post-LLM output check: every order number in the reply must be one the backend actually created or verified for
/// this customer. Anything else is treated as a hallucination and removed.
/// </summary>
public static partial class ResponseGuard
{
    [GeneratedRegex(@"\bORD-\d{8}-[A-Z0-9]{6}\b", RegexOptions.IgnoreCase)]
    private static partial Regex OrderNumberRegex();

    public static (string Text, IReadOnlyList<string> Warnings) Sanitize(string? reply, Func<string, bool> isVerifiedOrderNumber)
    {
        var warnings = new List<string>();
        if (string.IsNullOrWhiteSpace(reply)) return (string.Empty, warnings);

        var text = OrderNumberRegex().Replace(reply, m =>
        {
            if (isVerifiedOrderNumber(m.Value)) return m.Value;
            warnings.Add($"Removed unverified order number '{m.Value}' from the AI response.");
            return "[unverified order reference removed]";
        });

        return (text.Trim(), warnings);
    }
}
