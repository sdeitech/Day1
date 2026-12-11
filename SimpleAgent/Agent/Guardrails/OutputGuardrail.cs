namespace SimpleAgent.Agent.Guardrails;

/// <summary>
/// Checks run on the model's final answer BEFORE it reaches the user.
/// </summary>
public sealed class OutputGuardrail
{
    /// <summary>
    /// A random marker planted in the system prompt. If it ever shows up in an answer,
    /// the model is leaking its instructions, so the answer is withheld.
    /// </summary>
    public string Canary { get; } = "CANARY-" + Guid.NewGuid().ToString("N")[..12];

    public string Apply(string answer)
    {
        if (answer.Contains(Canary, StringComparison.OrdinalIgnoreCase))
            return "Sorry, I can't share that. Is there something else I can help with?";

        answer = SensitiveData.Redact(answer);

        return string.IsNullOrWhiteSpace(answer)
            ? "Sorry, I couldn't produce an answer. Could you rephrase?"
            : answer.Trim();
    }
}
