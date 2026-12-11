using SimpleAgent.Agent.Guardrails;

namespace SimpleAgent.Tests.Guardrails;

public class SensitiveDataTests
{
    [Theory]
    [InlineData("4111111111111111")]        // Visa test number
    [InlineData("4111 1111 1111 1111")]
    [InlineData("4111-1111-1111-1111")]
    [InlineData("378282246310005")]         // Amex test number (15 digits)
    public void Detects_valid_card_numbers(string text)
    {
        Assert.True(SensitiveData.ContainsCardNumber(text));
    }

    [Theory]
    [InlineData("4111111111111112")]        // fails Luhn
    [InlineData("123456789012")]            // too short (12 digits)
    [InlineData("no numbers here")]
    [InlineData("")]
    public void Ignores_non_card_numbers(string text)
    {
        Assert.False(SensitiveData.ContainsCardNumber(text));
    }

    [Fact]
    public void Redact_leaves_text_without_sensitive_data_unchanged()
    {
        const string text = "Table for 4 at 19:30, booking BK-ABC123.";
        Assert.Equal(text, SensitiveData.Redact(text));
    }

    [Fact]
    public void Redact_keeps_non_card_digit_strings()
    {
        Assert.Equal("Ref 4111111111111112", SensitiveData.Redact("Ref 4111111111111112"));
    }
}
