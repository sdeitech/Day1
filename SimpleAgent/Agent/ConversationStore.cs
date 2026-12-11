using System.Collections.Concurrent;
using Microsoft.Extensions.AI;

namespace SimpleAgent.Agent;

/// <summary>One line shown in the chat UI.</summary>
public sealed record ChatTurn(string Role, string Text, IReadOnlyList<string> ToolsUsed, bool IsNotice = false);

public sealed class Conversation
{
    /// <summary>Exact chat history (including tool calls/results) replayed to the model every turn.</summary>
    public List<ChatMessage> Messages { get; } = [];

    /// <summary>What the UI renders.</summary>
    public List<ChatTurn> Transcript { get; } = [];

    /// <summary>Serialises turns so two quick submits can't interleave the history.</summary>
    public SemaphoreSlim Lock { get; } = new(1, 1);

    public DateTimeOffset LastUsed { get; set; } = DateTimeOffset.UtcNow;
}

/// <summary>
/// Short-term, in-process conversation memory. Swap for Redis/SQL when you add
/// persistent memory later; nothing else in the agent needs to change.
/// </summary>
public sealed class ConversationStore
{
    private static readonly TimeSpan IdleExpiry = TimeSpan.FromHours(2);
    private readonly ConcurrentDictionary<string, Conversation> _items = new();

    public Conversation Get(string id)
    {
        Sweep();
        var convo = _items.GetOrAdd(id, _ => new Conversation());
        convo.LastUsed = DateTimeOffset.UtcNow;
        return convo;
    }

    public void Reset(string id) => _items.TryRemove(id, out _);

    private void Sweep()
    {
        var cutoff = DateTimeOffset.UtcNow - IdleExpiry;
        foreach (var (key, value) in _items)
            if (value.LastUsed < cutoff) _items.TryRemove(key, out _);
    }
}
