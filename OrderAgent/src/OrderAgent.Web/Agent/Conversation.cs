using System.Collections.Concurrent;
using System.Text.Json;
using Anthropic.Models.Beta.Messages;
using Microsoft.Extensions.Options;

namespace OrderAgent.Web.Agent;

/// <summary>A write action Claude asked for that is waiting on an operator decision.</summary>
public record PendingAction(
    string ActionId,          // = Claude's tool_use id
    string Tool,
    IReadOnlyDictionary<string, JsonElement> Input,
    string Summary);

public class Conversation
{
    public string Id { get; } = $"conv_{Guid.NewGuid():N}"[..17];

    /// <summary>Full message history sent to Claude (append-only).</summary>
    public List<BetaMessageParam> History { get; } = [];

    /// <summary>Write actions from the last assistant turn awaiting approval.</summary>
    public List<PendingAction> Pending { get; } = [];

    /// <summary>tool_result blocks already produced for that turn, sent together once approvals are in.</summary>
    public List<BetaContentBlockParam> HeldResults { get; } = [];

    /// <summary>One request at a time per conversation.</summary>
    public SemaphoreSlim Gate { get; } = new(1, 1);

    public DateTimeOffset LastActivity { get; set; } = DateTimeOffset.UtcNow;
}

public class ConversationNotFoundException(string id) : Exception($"Conversation '{id}' not found or expired. Start a new chat.");

public class ConversationConflictException(string message) : Exception(message);

public interface IConversationStore
{
    Conversation Create();
    Conversation Get(string id);
    bool Remove(string id);
}

public class InMemoryConversationStore(IOptions<AgentOptions> options, TimeProvider clock) : IConversationStore
{
    private readonly ConcurrentDictionary<string, Conversation> _items = new();

    public Conversation Create()
    {
        Sweep();
        var c = new Conversation { LastActivity = clock.GetUtcNow() };
        _items[c.Id] = c;
        return c;
    }

    public Conversation Get(string id)
    {
        if (!_items.TryGetValue(id, out var c) || IsExpired(c))
        {
            _items.TryRemove(id, out _);
            throw new ConversationNotFoundException(id);
        }
        c.LastActivity = clock.GetUtcNow();
        return c;
    }

    public bool Remove(string id) => _items.TryRemove(id, out _);

    private bool IsExpired(Conversation c) =>
        clock.GetUtcNow() - c.LastActivity > TimeSpan.FromMinutes(options.Value.ConversationTtlMinutes);

    private void Sweep()
    {
        foreach (var (id, c) in _items)
            if (IsExpired(c)) _items.TryRemove(id, out _);
    }
}
