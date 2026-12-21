using System.Text.Json;
using System.Text.Json.Nodes;
using AgenticForecast.Api.Configuration;
using AgenticForecast.Api.Llm;
using Microsoft.Extensions.Options;

namespace AgenticForecast.Api.Agents.Core;

public sealed record AgentRunResult(string Answer, int Iterations, bool HitLimit);

/// <summary>
/// The basic agent loop shared by the orchestrator and every specialist:
///   think (LLM) -> act (call tools) -> observe (tool results) -> repeat
/// until the model answers without calling a tool, or the step limit is hit.
/// </summary>
public sealed class AgentLoop(ILlmClient llm, IOptions<AgentOptions> options, ILogger<AgentLoop> logger)
{
    private readonly AgentOptions _opt = options.Value;

    public async Task<AgentRunResult> RunAsync(
        string agentName,
        string systemPrompt,
        string task,
        IReadOnlyList<AgentTool> tools,
        int maxIterations,
        int depth,
        AgentTrace trace,
        CancellationToken ct)
    {
        var messages = new List<ChatMessage> { ChatMessage.System(systemPrompt), ChatMessage.User(task) };
        var toolMap = tools.ToDictionary(t => t.Name, StringComparer.OrdinalIgnoreCase);
        var toolDefs = tools.Select(t => t.ToDefinition()).ToList();

        for (var i = 1; i <= maxIterations; i++)
        {
            ct.ThrowIfCancellationRequested();

            var response = await llm.CompleteAsync(messages, toolDefs, ct);
            Interlocked.Add(ref trace.PromptTokens, response.Usage.PromptTokens);
            Interlocked.Add(ref trace.CompletionTokens, response.Usage.CompletionTokens);

            var msg = response.Message;
            messages.Add(msg);

            if (!msg.HasToolCalls)
            {
                var answer = string.IsNullOrWhiteSpace(msg.Content) ? "(no answer returned)" : msg.Content!.Trim();
                trace.Add(agentName, depth, "final", $"Answered after {i} turn(s)", answer);
                return new AgentRunResult(answer, i, false);
            }

            trace.Add(agentName, depth, "llm_turn", $"Turn {i}: requested {msg.ToolCalls!.Count} tool call(s)",
                string.Join(", ", msg.ToolCalls.Select(c => c.Function.Name)));

            foreach (var call in msg.ToolCalls)
            {
                var result = await InvokeToolAsync(agentName, depth, call, toolMap, trace, ct);
                messages.Add(ChatMessage.ToolResult(call.Id, Clip(result, _opt.MaxToolResultChars)));
            }
        }

        // Step limit reached: ask once more, with no tools, for the best answer so far.
        trace.Add(agentName, depth, "limit", $"Reached {maxIterations} turns; forcing a final answer");
        messages.Add(ChatMessage.User(
            "You have reached the step limit. Do not call any more tools. " +
            "Give your best final answer now from what you already have, and say what is still unresolved."));
        var last = await llm.CompleteAsync(messages, null, ct);
        var forced = last.Message.Content?.Trim() ?? "(no answer returned)";
        trace.Add(agentName, depth, "final", "Forced final answer", forced);
        return new AgentRunResult(forced, maxIterations, true);
    }

    private async Task<string> InvokeToolAsync(
        string agentName, int depth, ToolCall call,
        IReadOnlyDictionary<string, AgentTool> toolMap, AgentTrace trace, CancellationToken ct)
    {
        if (!toolMap.TryGetValue(call.Function.Name, out var tool))
        {
            var err = Error($"Unknown tool '{call.Function.Name}'. Available: {string.Join(", ", toolMap.Keys)}");
            trace.Add(agentName, depth, "tool_call", $"{call.Function.Name} (unknown)", err);
            return err;
        }

        JsonObject args;
        try
        {
            args = JsonNode.Parse(string.IsNullOrWhiteSpace(call.Function.Arguments) ? "{}" : call.Function.Arguments)
                as JsonObject ?? new JsonObject();
        }
        catch (JsonException)
        {
            var err = Error("Arguments were not valid JSON. Send a JSON object that matches the tool schema.");
            trace.Add(agentName, depth, "tool_call", $"{tool.Name} (bad arguments)", call.Function.Arguments);
            return err;
        }

        try
        {
            var result = await tool.InvokeAsync(args, ct);
            trace.Add(agentName, depth, "tool_call", $"{tool.Name}({args.ToJsonString()})", result);
            return result;
        }
        catch (Exception ex) when (ex is not OperationCanceledException and not LlmException)
        {
            logger.LogWarning(ex, "Tool {Tool} failed", tool.Name);
            var err = Error(ex.Message);
            trace.Add(agentName, depth, "tool_call", $"{tool.Name} failed", err);
            return err;
        }
    }

    private static string Error(string message) => JsonSerializer.Serialize(new { error = message });

    private static string Clip(string s, int max) =>
        s.Length <= max ? s : s[..max] + $"... [truncated {s.Length - max} chars]";
}
