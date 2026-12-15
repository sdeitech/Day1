using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using Backend.Models;

namespace Backend.Services;

public class MockState
{
    public bool AwaitingConfirmation { get; set; }
    public List<string> Pending { get; set; } = new();
    public string? ModifyRef { get; set; }
    public bool WantsCancel { get; set; }
}

/// <summary>Conversation state for one chat session (kept in memory).</summary>
public class ChatSession
{
    public string Id { get; init; } = "";
    public int DomainId { get; init; }
    public SemaphoreSlim Lock { get; } = new(1, 1);

    /// <summary>Anthropic-format message history (user / assistant / tool_result turns).</summary>
    public List<JsonNode> Messages { get; } = new();

    /// <summary>Booking fields collected so far (what the Schema Inspector shows).</summary>
    public Dictionary<string, string> Collected { get; } = new(StringComparer.OrdinalIgnoreCase);

    public MockState Mock { get; } = new();
}

/// <summary>What happened during one chat turn (tool calls + any booking touched).</summary>
public class TurnContext
{
    public TurnContext(ChatSession session) => Session = session;
    public ChatSession Session { get; }
    public List<ToolCallInfo> Calls { get; } = new();
    public Booking? Booking { get; set; }
}

public class ChatSessionStore
{
    private readonly ConcurrentDictionary<string, ChatSession> _sessions = new();

    public ChatSession GetOrCreate(string sessionId, int domainId)
    {
        var s = _sessions.GetOrAdd(sessionId, id => new ChatSession { Id = id, DomainId = domainId });
        if (s.DomainId == domainId) return s;
        // Same session id but a different business: start fresh.
        var fresh = new ChatSession { Id = sessionId, DomainId = domainId };
        _sessions[sessionId] = fresh;
        return fresh;
    }
}
