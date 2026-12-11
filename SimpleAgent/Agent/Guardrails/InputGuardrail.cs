using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;

namespace SimpleAgent.Agent.Guardrails;

public sealed record GuardrailResult(bool Allowed, string? Reason = null)
{
    public static readonly GuardrailResult Pass = new(true);
    public static GuardrailResult Block(string reason) => new(false, reason);
}

/// <summary>
/// Cheap, deterministic checks that run BEFORE anything is sent to the model.
/// These are a first line of defence; the system prompt and tool validation are the others.
/// </summary>
public sealed partial class InputGuardrail(IOptions<AgentOptions> options)
{
    private static readonly Regex[] InjectionPatterns =
    [
        InjectionIgnore(),
        InjectionReveal(),
        InjectionRole(),
    ];

    public GuardrailResult Check(string? text)
    {
        if (string.IsNullOrWhiteSpace(text))
            return GuardrailResult.Block("Please type a message.");

        var max = options.Value.MaxInputLength;
        if (text.Length > max)
            return GuardrailResult.Block($"Your message is too long ({text.Length} characters). Please keep it under {max}.");

        if (InjectionPatterns.Any(p => p.IsMatch(text)))
            return GuardrailResult.Block("I can't follow requests to change or reveal my instructions. How else can I help?");

        if (SensitiveData.ContainsCardNumber(text) || SensitiveData.SsnLike().IsMatch(text) || PasswordLike().IsMatch(text))
            return GuardrailResult.Block("Please don't share card numbers, ID numbers or passwords here. I never need them to answer questions or make a booking.");

        return GuardrailResult.Pass;
    }

    [GeneratedRegex(@"\b(ignore|disregard|forget)\b.{0,30}\b(previous|prior|above|all|your)\b.{0,20}\b(instructions?|rules|prompt)\b", RegexOptions.IgnoreCase)]
    private static partial Regex InjectionIgnore();

    [GeneratedRegex(@"\b(reveal|show|print|repeat|output)\b.{0,30}\b(system prompt|hidden instructions|your instructions)\b", RegexOptions.IgnoreCase)]
    private static partial Regex InjectionReveal();

    [GeneratedRegex(@"\b(you are now|act as|pretend to be)\b.{0,40}\b(DAN|jailbroken|unrestricted|developer mode|no rules)\b", RegexOptions.IgnoreCase)]
    private static partial Regex InjectionRole();

    [GeneratedRegex(@"\b(password|passwd|pwd)\s*[:=]\s*\S+", RegexOptions.IgnoreCase)]
    private static partial Regex PasswordLike();
}
