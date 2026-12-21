using Microsoft.SemanticKernel;
using Microsoft.SemanticKernel.ChatCompletion;
using Microsoft.SemanticKernel.Connectors.OpenAI;
using RagAgent.Services;

namespace RagAgent.Agent;

/// <summary>One tool call the AI made during the loop (returned by the API so you can see the loop).</summary>
public sealed record AgentStep(int Step, string Tool, string Arguments, string ResultPreview);

/// <summary>The final answer plus every step the AI took to get there.</summary>
public sealed record AgentResult(string Answer, IReadOnlyList<AgentStep> Steps);

/// <summary>
/// The AI delegation loop, written out by hand so you can see every step:
///
///   1. Send the conversation to the LLM, along with the list of tools.
///   2. If the LLM asks for tool calls, run them in C# (access is checked inside each tool).
///   3. Add the tool results to the conversation and go back to step 1.
///   4. When the LLM replies with plain text instead of tool calls, that is the final answer.
///
/// Semantic Kernel can run this loop automatically (FunctionChoiceBehavior.Auto() with autoInvoke true);
/// we turn that off (autoInvoke: false) so the loop is visible and we can cap the number of steps.
/// </summary>
public sealed class DelegationLoopAgent
{
    private const int MaxSteps = 8;

    private readonly Kernel _kernel;
    private readonly IChatCompletionService _chat;
    private readonly UserContext _user;
    private readonly IReadOnlyList<KernelFunction> _toolList;
    private readonly Dictionary<string, KernelFunction> _tools;
    private readonly SemaphoreSlim _lock = new(1, 1); // one question at a time per conversation
    private ChatHistory _history = new();

    public DelegationLoopAgent(Kernel kernel, UserContext user, IReadOnlyList<KernelFunction> tools)
    {
        _kernel = kernel;
        _chat = kernel.GetRequiredService<IChatCompletionService>();
        _user = user;
        _toolList = tools;
        _tools = tools.ToDictionary(t => t.Name, StringComparer.OrdinalIgnoreCase);
        Reset();
    }

    /// <summary>Starts a fresh conversation. Called on startup and whenever the user switches.</summary>
    public void Reset() => _history = new ChatHistory(SystemPrompt.Build(_user.Current, DateOnly.FromDateTime(DateTime.Today)));

    public async Task<AgentResult> AskAsync(string question, bool printSteps = false, CancellationToken ct = default)
    {
        await _lock.WaitAsync(ct);
        try
        {
            var steps = new List<AgentStep>();
            _history.AddUserMessage(question);

            // OpenAI-style settings work for Azure OpenAI and for every OpenAI-compatible provider.
            // We hand the model our tool list explicitly, and run the tools ourselves (autoInvoke: false).
            var settings = new OpenAIPromptExecutionSettings
            {
                Temperature = 0,
                FunctionChoiceBehavior = FunctionChoiceBehavior.Auto(_toolList, autoInvoke: false)
            };

            int badToolNameRetries = 0;

            for (int step = 1; step <= MaxSteps; step++)
            {
                // 1. Ask the LLM what to do next.
                ChatMessageContent response;
                try
                {
                    response = await _chat.GetChatMessageContentAsync(_history, settings, _kernel, ct);
                }
                catch (HttpOperationException ex) when (ex.Message.Contains("tool_use_failed") && badToolNameRetries < 2)
                {
                    // Safety net: some providers (e.g. Groq) reject the reply if the model invents a tool name.
                    badToolNameRetries++;
                    _history.AddUserMessage(
                        $"(Note: your last tool call used a tool name that does not exist. Use only these exact tool names: {string.Join(", ", _tools.Keys)}. Now continue with my question.)");
                    continue;
                }
                _history.Add(response);

                // 4. No tool calls = final answer.
                var calls = FunctionCallContent.GetFunctionCalls(response).ToArray();
                if (calls.Length == 0)
                    return new AgentResult(response.Content ?? "(no answer)", steps);

                // 2 + 3. Run each requested tool and feed the result back.
                foreach (var call in calls)
                {
                    var result = await RunToolAsync(call, ct);

                    var record = new AgentStep(step, call.FunctionName, FormatArgs(call), Preview(result));
                    steps.Add(record);
                    if (printSteps) Print(record);

                    _history.Add(result.ToChatMessage());
                }
            }

            return new AgentResult(
                "I could not complete this request within the allowed number of steps. Please try a more specific question.",
                steps);
        }
        finally
        {
            _lock.Release();
        }
    }

    /// <summary>Finds the tool the model asked for and runs it. Tolerates a "Plugin-" prefix on the name.</summary>
    private async Task<FunctionResultContent> RunToolAsync(FunctionCallContent call, CancellationToken ct)
    {
        var name = call.FunctionName;
        var dash = name.LastIndexOf('-');
        if (dash >= 0) name = name[(dash + 1)..];

        if (!_tools.TryGetValue(name, out var tool))
            return new FunctionResultContent(call, $"TOOL_ERROR: unknown tool '{call.FunctionName}'. Available: {string.Join(", ", _tools.Keys)}");

        try
        {
            var output = await tool.InvokeAsync(_kernel, call.Arguments ?? new KernelArguments(), ct);
            return new FunctionResultContent(call, output.GetValue<object>());
        }
        catch (Exception ex)
        {
            return new FunctionResultContent(call, $"TOOL_ERROR: {ex.Message}");
        }
    }

    private static string FormatArgs(FunctionCallContent call) =>
        call.Arguments is null
            ? ""
            : string.Join(", ", call.Arguments.Where(a => a.Value is not null).Select(a => $"{a.Key}=\"{a.Value}\""));

    private static string Preview(FunctionResultContent result)
    {
        var firstLine = (result.Result?.ToString() ?? "").Split('\n')[0];
        return firstLine.Length > 110 ? firstLine[..110] + "..." : firstLine;
    }

    private static void Print(AgentStep s)
    {
        Console.ForegroundColor = ConsoleColor.DarkYellow;
        Console.WriteLine($"  [step {s.Step}] AI delegates -> {s.Tool}({s.Arguments})");
        Console.ForegroundColor = s.ResultPreview.StartsWith("ACCESS_DENIED") ? ConsoleColor.Red : ConsoleColor.DarkGray;
        Console.WriteLine($"           tool returned: {s.ResultPreview}");
        Console.ResetColor();
    }
}
