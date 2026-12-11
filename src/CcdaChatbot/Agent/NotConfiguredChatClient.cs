using Microsoft.Extensions.AI;

namespace CcdaChatbot.Agent;

/// <summary>
/// Stands in for a provider that is missing its setup (such as an API key), so the app still
/// starts, uploads still work, and each question gets an error saying what to set.
/// </summary>
public sealed class NotConfiguredChatClient(string problem) : IChatClient
{
    public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default) =>
        throw new InvalidOperationException(problem);

    public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default) =>
        throw new InvalidOperationException(problem);

    public object? GetService(Type serviceType, object? serviceKey = null) => null;

    public void Dispose() { }
}
