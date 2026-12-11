using Agent.Application.Abstractions;

namespace Agent.Application.Services;

public sealed class AgentRegistry(IEnumerable<IAgent> agents) : IAgentRegistry
{
    private readonly Dictionary<string, IAgent> _agents = agents.ToDictionary(a => a.AgentType, StringComparer.OrdinalIgnoreCase);

    public IAgent? Find(string agentType) => _agents.GetValueOrDefault(agentType);
    public IReadOnlyList<IAgent> All => [.. _agents.Values];
}

public sealed class ToolRegistry : IToolRegistry
{
    private readonly IReadOnlyList<IAgentTool> _tools;

    public ToolRegistry(IEnumerable<IAgentTool> tools)
    {
        _tools = [.. tools];
        var duplicates = _tools.GroupBy(t => (t.AgentType, t.Name)).Where(g => g.Count() > 1).Select(g => g.Key).ToList();
        if (duplicates.Count > 0)
            throw new InvalidOperationException($"Duplicate tool registrations: {string.Join(", ", duplicates)}");
    }

    public IReadOnlyList<IAgentTool> GetTools(string agentType) =>
        [.. _tools.Where(t => t.AgentType == "*" || string.Equals(t.AgentType, agentType, StringComparison.OrdinalIgnoreCase))];

    public IAgentTool? Find(string agentType, string toolName) =>
        _tools.FirstOrDefault(t => string.Equals(t.AgentType, agentType, StringComparison.OrdinalIgnoreCase) && t.Name == toolName)
        ?? _tools.FirstOrDefault(t => t.AgentType == "*" && t.Name == toolName);
}
