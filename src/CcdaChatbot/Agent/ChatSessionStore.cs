using System.Collections.Concurrent;
using CcdaChatbot.Ccda;
using Microsoft.Extensions.AI;

namespace CcdaChatbot.Agent;

/// <summary>One uploaded C-CDA and the conversation about it.</summary>
public sealed class ChatSession(string id, CcdaDocument document)
{
    public string Id { get; } = id;
    public CcdaDocument Document { get; } = document;
    public IList<AITool> Tools { get; } = new CcdaTools(document).AsAITools();

    /// <summary>Append-only: earlier turns are never edited, so the model sees one consistent history.</summary>
    public List<ChatMessage> History { get; } = [];

    /// <summary>One question at a time per session, so two quick sends can't interleave the history.</summary>
    public SemaphoreSlim Lock { get; } = new(1, 1);

    public DateTimeOffset LastUsed { get; set; } = DateTimeOffset.UtcNow;
}

/// <summary>
/// Sessions live in memory only. A C-CDA is patient health information, so nothing is
/// written to disk and an idle session is dropped after <see cref="IdleTimeout"/>.
/// </summary>
public sealed class ChatSessionStore(TimeProvider clock)
{
    public static readonly TimeSpan IdleTimeout = TimeSpan.FromHours(1);

    private readonly ConcurrentDictionary<string, ChatSession> _sessions = new();

    public ChatSession Create(CcdaDocument document)
    {
        RemoveIdle();
        var session = new ChatSession(Guid.NewGuid().ToString("N"), document) { LastUsed = clock.GetUtcNow() };
        _sessions[session.Id] = session;
        return session;
    }

    public ChatSession? Get(string id)
    {
        RemoveIdle();
        if (!_sessions.TryGetValue(id, out var session)) return null;
        session.LastUsed = clock.GetUtcNow();
        return session;
    }

    public bool Remove(string id) => _sessions.TryRemove(id, out _);

    private void RemoveIdle()
    {
        var cutoff = clock.GetUtcNow() - IdleTimeout;
        foreach (var (id, session) in _sessions)
            if (session.LastUsed < cutoff) _sessions.TryRemove(id, out _);
    }
}
