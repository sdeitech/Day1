using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.Extensions.Options;
using OrderBookingAgent.Application.Abstractions;
using OrderBookingAgent.Application.Options;
using OrderBookingAgent.Application.Sessions;

namespace OrderBookingAgent.Infrastructure.Sessions;

/// <summary>
/// In-memory session store with sliding idle expiry. State is stored as JSON (not as live object references), so
/// sessions are fully isolated and the behaviour matches a future Redis/IDistributedCache implementation.
/// </summary>
public sealed class InMemorySessionStore(IClock clock, IOptions<SessionOptions> options) : ISessionStore
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly ConcurrentDictionary<string, Entry> _entries = new(StringComparer.Ordinal);
    private readonly TimeSpan _idleTimeout = TimeSpan.FromMinutes(Math.Max(1, options.Value.IdleTimeoutMinutes));

    public Task<AgentSessionState?> GetAsync(string sessionId, CancellationToken ct = default)
    {
        if (!_entries.TryGetValue(sessionId, out var entry)) return Task.FromResult<AgentSessionState?>(null);

        if (entry.ExpiresAtUtc <= clock.UtcNow)
        {
            _entries.TryRemove(sessionId, out _);
            return Task.FromResult<AgentSessionState?>(null);
        }

        return Task.FromResult(JsonSerializer.Deserialize<AgentSessionState>(entry.Json, Json));
    }

    public Task SaveAsync(AgentSessionState state, CancellationToken ct = default)
    {
        _entries[state.SessionId] = new Entry(JsonSerializer.Serialize(state, Json), clock.UtcNow.Add(_idleTimeout));
        PurgeExpired();
        return Task.CompletedTask;
    }

    public Task<bool> RemoveAsync(string sessionId, CancellationToken ct = default) =>
        Task.FromResult(_entries.TryRemove(sessionId, out _));

    private void PurgeExpired()
    {
        if (_entries.Count < 1000) return;
        var now = clock.UtcNow;
        foreach (var (key, value) in _entries)
        {
            if (value.ExpiresAtUtc <= now) _entries.TryRemove(key, out _);
        }
    }

    private sealed record Entry(string Json, DateTime ExpiresAtUtc);
}
