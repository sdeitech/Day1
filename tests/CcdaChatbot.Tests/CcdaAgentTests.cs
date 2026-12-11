using CcdaChatbot.Agent;
using Microsoft.Extensions.AI;

namespace CcdaChatbot.Tests;

/// <summary>
/// Runs the real agent loop (Microsoft.Extensions.AI function invocation) against a scripted
/// model, so the tool calling and the conversation memory are tested without an AI provider.
/// </summary>
public class CcdaAgentTests
{
    [Fact]
    public async Task Runs_the_tool_the_model_asks_for_and_returns_its_final_answer()
    {
        var model = new ScriptedModel(
            Call("get_section", new() { ["section"] = "medications" }),
            Text("She takes Tylenol 500mg as needed (medications)."));
        var (agent, session) = Setup(model);

        var reply = await agent.AskAsync(session, "What is she taking?", default);

        Assert.Equal("She takes Tylenol 500mg as needed (medications).", reply.Text);
        Assert.Null(reply.Notice);
        var call = Assert.Single(reply.ToolCalls);
        Assert.Equal("get_section", call.Name);
        Assert.Contains("medications", call.Arguments);

        // The model's second request carried the tool's output: the real section text.
        var toolResult = model.Requests[1].SelectMany(m => m.Contents).OfType<FunctionResultContent>().Single();
        Assert.Contains("Tylenol 500mg", toolResult.Result?.ToString());
    }

    [Fact]
    public async Task Sends_the_earlier_conversation_with_a_follow_up_question()
    {
        var model = new ScriptedModel(
            Call("search_record", new() { ["query"] = "tylenol" }),
            Text("Yes, Tylenol 500mg (medications)."),
            Text("It started on June 22, 2015 (medications)."));
        var (agent, session) = Setup(model);

        await agent.AskAsync(session, "Is she on Tylenol?", default);
        await agent.AskAsync(session, "Since when?", default);

        var followUp = model.Requests[2];
        Assert.Equal(ChatRole.System, followUp[0].Role);
        Assert.Contains(followUp, m => m.Role == ChatRole.User && m.Text == "Is she on Tylenol?");
        Assert.Contains(followUp, m => m.Contents.OfType<FunctionResultContent>().Any());
        Assert.Equal("Since when?", followUp[^1].Text);
    }

    [Fact]
    public async Task Leaves_the_history_untouched_when_the_ai_call_fails()
    {
        var (agent, session) = Setup(new ScriptedModel(new HttpRequestException("connection refused")));

        await Assert.ThrowsAsync<HttpRequestException>(() => agent.AskAsync(session, "Anything?", default));

        Assert.DoesNotContain(session.History, m => m.Role == ChatRole.User);
    }

    [Fact]
    public async Task Flags_an_answer_the_model_declined()
    {
        var declined = new ChatResponse(new ChatMessage(ChatRole.Assistant, "")) { FinishReason = ChatFinishReason.ContentFilter };
        var (agent, session) = Setup(new ScriptedModel(declined));

        var reply = await agent.AskAsync(session, "Anything?", default);

        Assert.Equal("The AI declined to answer this question.", reply.Notice);
    }

    // ---- helpers ----

    private static (CcdaAgent, ChatSession) Setup(IChatClient model)
    {
        var client = new ChatClientBuilder(model).UseFunctionInvocation().Build();
        return (new CcdaAgent(client, TimeProvider.System), new ChatSession("test", Samples.KatherineJones()));
    }

    private static int _callIds;

    private static ChatResponse Call(string tool, Dictionary<string, object?> args) =>
        new(new ChatMessage(ChatRole.Assistant, [new FunctionCallContent($"call_{Interlocked.Increment(ref _callIds)}", tool, args)]))
        { FinishReason = ChatFinishReason.ToolCalls };

    private static ChatResponse Text(string text) =>
        new(new ChatMessage(ChatRole.Assistant, text)) { FinishReason = ChatFinishReason.Stop };

    /// <summary>Returns canned responses in order and records every request it receives.</summary>
    private sealed class ScriptedModel(params object[] script) : IChatClient
    {
        private readonly Queue<object> _script = new(script);
        public List<List<ChatMessage>> Requests { get; } = [];

        public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default)
        {
            Requests.Add(messages.ToList());
            return _script.Dequeue() switch
            {
                ChatResponse r => Task.FromResult(r),
                Exception e => Task.FromException<ChatResponse>(e),
                var other => throw new InvalidOperationException($"Bad script entry {other}"),
            };
        }

        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();

        public object? GetService(Type serviceType, object? serviceKey = null) => null;
        public void Dispose() { }
    }
}
