using System.Text.Json;
using System.Text.Json.Nodes;
using AgenticForecast.Api.Agents.Core;
using AgenticForecast.Api.Configuration;
using Microsoft.Extensions.Options;

namespace AgenticForecast.Api.Agents;

public sealed record AgentRunRequest(string Goal, int? MaxIterations = null);

public sealed record AgentRunResponse(
    string Answer,
    int OrchestratorIterations,
    int Delegations,
    bool HitLimit,
    long ElapsedMs,
    int PromptTokens,
    int CompletionTokens,
    IReadOnlyList<TraceStep> Trace);

/// <summary>
/// The delegation loop.
///
///   Goal -> Orchestrator (LLM) plans
///        -> delegate_task(agent, task)  -> Specialist runs its own tool loop -> result
///        -> Orchestrator reads the result, decides: delegate again, or answer
///        -> ... until it answers, or the iteration / delegation limit is reached.
///
/// The orchestrator has no domain tools of its own. It can only delegate, which keeps
/// planning (orchestrator) apart from doing (specialists).
/// </summary>
public sealed class OrchestratorAgent(
    AgentLoop loop,
    IEnumerable<ISpecialistAgent> specialists,
    IOptions<AgentOptions> options,
    ILogger<OrchestratorAgent> logger)
{
    private const string Name = "orchestrator";
    private readonly AgentOptions _opt = options.Value;
    private readonly IReadOnlyDictionary<string, ISpecialistAgent> _specialists =
        specialists.ToDictionary(s => s.Name, StringComparer.OrdinalIgnoreCase);

    public IReadOnlyCollection<ISpecialistAgent> Specialists => _specialists.Values.ToList();

    public async Task<AgentRunResponse> RunAsync(AgentRunRequest request, CancellationToken ct, Action<TraceStep>? onStep = null)
    {
        var trace = new AgentTrace { StepAdded = onStep };
        trace.Add(Name, 0, "goal", "Received goal", request.Goal);

        var maxIterations = Math.Clamp(request.MaxIterations ?? _opt.OrchestratorMaxIterations, 1, 20);
        var tools = new List<AgentTool> { BuildDelegateTool(trace) };

        var result = await loop.RunAsync(Name, BuildSystemPrompt(), request.Goal, tools, maxIterations, 0, trace, ct);

        logger.LogInformation("Run finished: {Iterations} iterations, {Delegations} delegations, {Ms} ms",
            result.Iterations, trace.Delegations, trace.ElapsedMs);

        return new AgentRunResponse(result.Answer, result.Iterations, trace.Delegations, result.HitLimit,
            trace.ElapsedMs, trace.PromptTokens, trace.CompletionTokens, trace.Steps);
    }

    private AgentTool BuildDelegateTool(AgentTrace trace)
    {
        var names = new JsonArray(_specialists.Keys.Select(k => (JsonNode)JsonValue.Create(k)!).ToArray());
        var schema = new JsonObject
        {
            ["type"] = "object",
            ["properties"] = new JsonObject
            {
                ["agent"] = new JsonObject
                {
                    ["type"] = "string",
                    ["enum"] = names,
                    ["description"] = "Which specialist should do this task."
                },
                ["task"] = new JsonObject
                {
                    ["type"] = "string",
                    ["description"] = "A clear, self-contained instruction. The specialist cannot see the user's goal or other agents' work, so include any dates, ids, flowers or earlier findings it needs."
                }
            },
            ["required"] = new JsonArray("agent", "task")
        };

        return new AgentTool(
            "delegate_task",
            "Hand one focused task to a specialist agent and get its written result back.",
            schema.ToJsonString(),
            async (args, ct) =>
            {
                var agentName = args.Str("agent") ?? "";
                var task = args.Str("task") ?? "";

                if (!_specialists.TryGetValue(agentName, out var agent))
                    return new { error = $"No agent named '{agentName}'.", available = _specialists.Keys };

                if (string.IsNullOrWhiteSpace(task))
                    return new { error = "task is empty." };

                if (Interlocked.Increment(ref trace.Delegations) > _opt.MaxDelegations)
                    return new { error = $"Delegation limit ({_opt.MaxDelegations}) reached. Answer the user now with what you have." };

                trace.Add(Name, 0, "delegation", $"-> {agent.Name}", task);

                var sub = await loop.RunAsync(agent.Name, agent.SystemPrompt, task, agent.Tools,
                    _opt.SpecialistMaxIterations, 1, trace, ct);

                trace.Add(Name, 0, "delegation_result", $"<- {agent.Name} ({sub.Iterations} turn(s))", sub.Answer);
                return new { agent = agent.Name, completed = !sub.HitLimit, result = sub.Answer };
            });
    }

    private string BuildSystemPrompt()
    {
        var roster = string.Join("\n", _specialists.Values.Select(s => $"- {s.Name}: {s.Description}"));
        return $"""
            You are the orchestrator of a small team of AI agents for two prediction use cases:
            HSS (remote patient monitoring: flag patients who may cross a risk threshold tomorrow) and
            ESS (flower demand forecasting: expected units per flower tomorrow).

            You cannot read data or run models yourself. You work only by delegating with the delegate_task tool.

            Your team:
            {roster}

            How to work:
            1. Break the goal into small tasks. Delegate one task at a time, to the agent best suited for it.
            2. Give each agent everything it needs in the task text (dates, patient ids, flowers, earlier findings).
            3. Read each result. Decide whether you have enough, need another delegation, or need to correct course.
            4. Before giving any final HSS patient list or ESS order advice to the user, delegate a check to
               review_agent and fix anything it raises.
            5. Stop delegating when the goal is answered. Do not repeat a task that already succeeded.

            Final answer rules:
            - Use short, plain language. Lead with the answer, then the key numbers.
            - Only state numbers that came back from your agents. Never invent figures.
            - HSS flags are requests for clinician review, never a diagnosis or a trigger for treatment.
            - For ESS, report MAE and WAPE, and mention stockout days where they limit the forecast.
            - Say what is still unresolved, if anything.
            Today's date is {DateTime.UtcNow:yyyy-MM-dd}.
            """;
    }
}
