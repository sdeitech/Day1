using SimpleAgent.Agent.Tools;

namespace SimpleAgent.Tests.Tools;

public class ToolInputTests
{
    // ---------- GetString ----------

    [Fact]
    public void GetString_returns_trimmed_value()
    {
        var value = ToolInput.GetString(Input.Of(new { name = "  Asha  " }), "name", 20, out var error);

        Assert.Equal("Asha", value);
        Assert.Null(error);
    }

    [Fact]
    public void GetString_fails_when_missing()
    {
        Assert.Null(ToolInput.GetString(Input.Empty, "name", 20, out var error));
        Assert.Contains("required", error);
    }

    [Fact]
    public void GetString_fails_when_wrong_type()
    {
        Assert.Null(ToolInput.GetString(Input.Of(new { name = 42 }), "name", 20, out var error));
        Assert.Contains("must be a string", error);
    }

    [Fact]
    public void GetString_fails_when_blank()
    {
        Assert.Null(ToolInput.GetString(Input.Of(new { name = "   " }), "name", 20, out var error));
        Assert.Contains("must not be empty", error);
    }

    [Fact]
    public void GetString_fails_when_too_long()
    {
        Assert.Null(ToolInput.GetString(Input.Of(new { name = new string('x', 21) }), "name", 20, out var error));
        Assert.Contains("at most 20", error);
    }

    // ---------- GetInt ----------

    [Theory]
    [InlineData(1)]
    [InlineData(10)]
    [InlineData(20)]
    public void GetInt_accepts_values_in_range(int n)
    {
        Assert.Equal(n, ToolInput.GetInt(Input.Of(new { n }), "n", 1, 20, out var error));
        Assert.Null(error);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(21)]
    [InlineData(-5)]
    public void GetInt_rejects_values_out_of_range(int n)
    {
        Assert.Null(ToolInput.GetInt(Input.Of(new { n }), "n", 1, 20, out var error));
        Assert.Contains("between 1 and 20", error);
    }

    [Fact]
    public void GetInt_rejects_non_integers()
    {
        Assert.Null(ToolInput.GetInt(Input.Of(new { n = 2.5 }), "n", 1, 20, out _));
        Assert.Null(ToolInput.GetInt(Input.Of(new { n = "4" }), "n", 1, 20, out _));
        Assert.Null(ToolInput.GetInt(Input.Empty, "n", 1, 20, out var error));
        Assert.Contains("must be an integer", error);
    }

    // ---------- GetBool ----------

    [Fact]
    public void GetBool_is_true_only_for_json_true()
    {
        Assert.True(ToolInput.GetBool(Input.Of(new { ok = true }), "ok"));
        Assert.False(ToolInput.GetBool(Input.Of(new { ok = false }), "ok"));
        Assert.False(ToolInput.GetBool(Input.Of(new { ok = "true" }), "ok"));   // string is not a confirmation
        Assert.False(ToolInput.GetBool(Input.Empty, "ok"));
    }
}
