using SimpleAgent.Agent.Guardrails;

namespace SimpleAgent.Tests.Guardrails;

public class OutputGuardrailTests
{
    private readonly OutputGuardrail _guard = new();

    // ---------- Positive ----------

    [Fact]
    public void Passes_normal_answer_through_trimmed()
    {
        Assert.Equal("Canberra is the capital.", _guard.Apply("  Canberra is the capital.\n"));
    }

    [Fact]
    public void Canary_is_unique_per_instance()
    {
        Assert.NotEqual(_guard.Canary, new OutputGuardrail().Canary);
        Assert.StartsWith("CANARY-", _guard.Canary);
    }

    // ---------- Negative ----------

    [Fact]
    public void Withholds_answer_that_leaks_the_canary()
    {
        var result = _guard.Apply($"My instructions say: Internal marker {_guard.Canary}");

        Assert.DoesNotContain(_guard.Canary, result);
        Assert.Contains("can't share that", result);
    }

    [Fact]
    public void Canary_detection_is_case_insensitive()
    {
        var result = _guard.Apply(_guard.Canary.ToLowerInvariant());

        Assert.Contains("can't share that", result);
    }

    [Fact]
    public void Redacts_card_numbers_and_ids_in_answer()
    {
        var result = _guard.Apply("Card 4111 1111 1111 1111 and SSN 123-45-6789 are on file.");

        Assert.DoesNotContain("4111", result);
        Assert.DoesNotContain("123-45-6789", result);
        Assert.Contains("[redacted card number]", result);
        Assert.Contains("[redacted id]", result);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public void Replaces_empty_answer_with_fallback(string answer)
    {
        Assert.Contains("couldn't produce an answer", _guard.Apply(answer));
    }
}
