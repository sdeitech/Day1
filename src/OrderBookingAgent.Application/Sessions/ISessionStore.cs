namespace OrderBookingAgent.Application.Sessions;

/// <summary>
/// Session persistence abstraction. The POC uses an in-memory implementation; a Redis implementation
/// (e.g. IDistributedCache-backed) can be registered instead without touching business logic.
/// </summary>
public interface ISessionStore
{
    Task<AgentSessionState?> GetAsync(string sessionId, CancellationToken ct = default);
    Task SaveAsync(AgentSessionState state, CancellationToken ct = default);
    Task<bool> RemoveAsync(string sessionId, CancellationToken ct = default);
}
