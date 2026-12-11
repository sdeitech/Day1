using System.Runtime.CompilerServices;
using Microsoft.Extensions.AI;

namespace OrderBookingAgent.Tests.TestInfrastructure;

/// <summary>
/// Deterministic fake LLM for tests: a delegate decides each response from the full message list, which lets tests
/// simulate a misbehaving / prompt-injected model (e.g. calling ConfirmOrder without consent or looping on tools).
/// </summary>
public sealed class ScriptedChatClient(Func<IReadOnlyList<ChatMessage>, int, ChatResponse> script) : IChatClient
{
    private int _calls;

    public int Calls => _calls;

    public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default)
    {
        var call = Interlocked.Increment(ref _calls);
        return Task.FromResult(script(messages.ToList(), call));
    }

    public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null,
        [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        var response = await GetResponseAsync(messages, options, cancellationToken);
        foreach (var update in response.ToChatResponseUpdates()) yield return update;
    }

    public object? GetService(Type serviceType, object? serviceKey = null) => null;

    public void Dispose() { }

    public static ChatResponse ToolCall(string tool, Dictionary<string, object?>? args = null) =>
        new(new ChatMessage(ChatRole.Assistant, [new FunctionCallContent($"call_{Guid.NewGuid():N}", tool, args ?? new())]));

    public static ChatResponse Say(string text) => new(new ChatMessage(ChatRole.Assistant, text));

    public static bool HasToolResult(IReadOnlyList<ChatMessage> messages) =>
        messages.SkipWhile(m => m.Role != ChatRole.User).Any(m => m.Contents.OfType<FunctionResultContent>().Any());
}
