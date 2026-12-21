namespace AgenticForecast.Api.Agents.Core;

/// <summary>A worker the orchestrator can delegate to. It has its own prompt and its own tools.</summary>
public interface ISpecialistAgent
{
    /// <summary>Stable id the orchestrator uses, e.g. "hss_risk_agent".</summary>
    string Name { get; }

    /// <summary>What it is good at. The orchestrator reads this to decide who to delegate to.</summary>
    string Description { get; }

    string SystemPrompt { get; }

    IReadOnlyList<AgentTool> Tools { get; }
}
