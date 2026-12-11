namespace OrderAgent.Web.Agent;

public class AgentOptions
{
    public const string Section = "Agent";

    /// <summary>
    /// "local"  = built-in agent, no API key or internet needed (default).
    /// "claude" = Claude AI agent (needs an API key).
    /// "auto"   = Claude if a key is configured, otherwise local.
    /// </summary>
    public string Mode { get; set; } = "local";

    /// <summary>Claude model id (Claude mode only).</summary>
    public string Model { get; set; } = "claude-opus-5-5";

    /// <summary>Max Claude calls per user message (stops runaway tool loops).</summary>
    public int MaxStepsPerTurn { get; set; } = 15;

    public int MaxTokens { get; set; } = 16000;

    /// <summary>low | medium | high | xhigh | max.</summary>
    public string Effort { get; set; } = "medium";

    /// <summary>Idle conversations older than this are removed.</summary>
    public int ConversationTtlMinutes { get; set; } = 60;
}
