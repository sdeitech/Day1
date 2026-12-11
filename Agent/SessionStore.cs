using System.Collections.Concurrent;
using System.Text.Json.Nodes;

namespace BookingAgent.Agent;

public class PendingBooking
{
    public required JsonObject Details { get; init; }
    public required string Summary { get; init; }
    public required string Token { get; init; }
    public required int PreparedAtUserTurn { get; init; }
}

public class Session
{
    public JsonArray Messages { get; } = new();
    public int UserTurns { get; set; }
    public PendingBooking? Pending { get; set; }
}

/// <summary>In-memory for the demo. Use Redis/SQL in production so the agent stays stateless.</summary>
public class SessionStore
{
    private readonly ConcurrentDictionary<string, Session> _sessions = new();
    public Session Get(string userId, string sessionId) => _sessions.GetOrAdd($"{userId}:{sessionId}", _ => new Session());
}
