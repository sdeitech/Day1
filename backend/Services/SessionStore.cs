using System.Collections.Concurrent;
using Backend.Models;

namespace Backend.Services;

public record ChatTurn(string Role, string Text);

/// <summary>Per-session conversation state, kept in memory.</summary>
public class SessionState
{
    public int DomainId { get; set; }
    public List<ChatTurn> History { get; } = new();
    /// <summary>Booking fields collected so far (shown in the Schema Inspector).</summary>
    public Dictionary<string, string> Fields { get; } = new(StringComparer.OrdinalIgnoreCase);
    public bool BookingDone { get; set; }

    // --- used by the offline mock LLM only ---
    public bool AwaitingConfirm { get; set; }
    public List<string> LastAsked { get; set; } = new();

    public void ResetBookingProgress()
    {
        Fields.Clear();
        BookingDone = false;
        AwaitingConfirm = false;
        LastAsked = new();
    }
}

public class SessionStore
{
    readonly ConcurrentDictionary<string, SessionState> _sessions = new();

    public SessionState Get(string sessionId, int domainId)
    {
        var s = _sessions.GetOrAdd(sessionId, _ => new SessionState { DomainId = domainId });
        if (s.DomainId != domainId)
        {
            s.DomainId = domainId;
            s.History.Clear();
            s.ResetBookingProgress();
        }
        return s;
    }
}

/// <summary>Everything a tool needs to know about the current chat turn.</summary>
public class ToolContext
{
    public required SessionState State { get; init; }
    public Booking? ChangedBooking { get; set; }
    public List<ToolCallTrace> Traces { get; } = new();
}
