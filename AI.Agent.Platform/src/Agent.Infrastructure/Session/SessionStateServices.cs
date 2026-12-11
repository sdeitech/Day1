using System.Collections.Concurrent;
using Agent.Application.Abstractions;
using StackExchange.Redis;

namespace Agent.Infrastructure.Session;

/// <summary>Redis-backed session state: distributed turn locks, session heartbeat and usage counters.</summary>
public sealed class RedisSessionStateService(IConnectionMultiplexer redis) : ISessionStateService
{
    private const string Prefix = "agentplatform:";

    public async Task<IAsyncDisposable?> TryAcquireTurnLockAsync(Guid conversationId, TimeSpan ttl, CancellationToken ct)
    {
        var db = redis.GetDatabase();
        var key = $"{Prefix}lock:{conversationId:N}";
        var token = Guid.NewGuid().ToString("N");
        return await db.LockTakeAsync(key, token, ttl) ? new Releaser(db, key, token) : null;
    }

    public Task TouchAsync(Guid conversationId, string userId, TimeSpan ttl, CancellationToken ct) =>
        redis.GetDatabase().StringSetAsync($"{Prefix}session:{conversationId:N}", userId, ttl);

    public Task<bool> IsActiveAsync(Guid conversationId, CancellationToken ct) =>
        redis.GetDatabase().KeyExistsAsync($"{Prefix}session:{conversationId:N}");

    public async Task<long> IncrementDailyCounterAsync(string tenantId, string userId, string agentKey, CancellationToken ct)
    {
        var db = redis.GetDatabase();
        var key = $"{Prefix}usage:{tenantId}:{agentKey}:{userId}:{DateTime.UtcNow:yyyyMMdd}";
        var value = await db.StringIncrementAsync(key);
        if (value == 1) await db.KeyExpireAsync(key, TimeSpan.FromDays(1));
        return value;
    }

    private sealed class Releaser(IDatabase db, string key, string token) : IAsyncDisposable
    {
        public async ValueTask DisposeAsync() => await db.LockReleaseAsync(key, token);
    }
}

/// <summary>Single-instance fallback used when Redis is not configured (local development, tests).</summary>
public sealed class InMemorySessionStateService(TimeProvider time) : ISessionStateService
{
    private readonly ConcurrentDictionary<string, DateTimeOffset> _locks = new();
    private readonly ConcurrentDictionary<Guid, DateTimeOffset> _sessions = new();
    private readonly ConcurrentDictionary<string, long> _counters = new();

    public Task<IAsyncDisposable?> TryAcquireTurnLockAsync(Guid conversationId, TimeSpan ttl, CancellationToken ct)
    {
        var key = conversationId.ToString("N");
        var now = time.GetUtcNow();
        var acquired = false;
        _locks.AddOrUpdate(key, _ => { acquired = true; return now.Add(ttl); },
            (_, expires) => { if (expires < now) { acquired = true; return now.Add(ttl); } return expires; });
        return Task.FromResult<IAsyncDisposable?>(acquired ? new Releaser(() => _locks.TryRemove(key, out DateTimeOffset _)) : null);
    }

    public Task TouchAsync(Guid conversationId, string userId, TimeSpan ttl, CancellationToken ct)
    {
        _sessions[conversationId] = time.GetUtcNow().Add(ttl);
        return Task.CompletedTask;
    }

    public Task<bool> IsActiveAsync(Guid conversationId, CancellationToken ct) =>
        Task.FromResult(_sessions.TryGetValue(conversationId, out var expires) && expires > time.GetUtcNow());

    public Task<long> IncrementDailyCounterAsync(string tenantId, string userId, string agentKey, CancellationToken ct) =>
        Task.FromResult(_counters.AddOrUpdate($"{tenantId}:{agentKey}:{userId}:{time.GetUtcNow():yyyyMMdd}", 1, (_, v) => v + 1));

    private sealed class Releaser(Action release) : IAsyncDisposable
    {
        public ValueTask DisposeAsync() { release(); return ValueTask.CompletedTask; }
    }
}
