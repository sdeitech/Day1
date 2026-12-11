using Microsoft.Extensions.Options;
using OrderBookingAgent.Application.Abstractions;
using OrderBookingAgent.Application.Options;

namespace OrderBookingAgent.Application.Sessions;

public sealed class SessionService(ISessionStore store, IClock clock, IOptions<SessionOptions> options)
{
    private readonly SessionOptions _options = options.Value;

    public async Task<AgentSessionState> CreateAsync(CancellationToken ct = default)
    {
        var now = clock.UtcNow;
        var state = new AgentSessionState
        {
            SessionId = $"sess_{Guid.NewGuid():N}",
            CreatedAtUtc = now,
            LastActivityUtc = now,
            WorkflowState = WorkflowState.New
        };
        await store.SaveAsync(state, ct);
        return state;
    }

    public Task<AgentSessionState?> GetAsync(string sessionId, CancellationToken ct = default) =>
        IsValidSessionId(sessionId) ? store.GetAsync(sessionId, ct) : Task.FromResult<AgentSessionState?>(null);

    public async Task SaveAsync(AgentSessionState state, CancellationToken ct = default)
    {
        state.LastActivityUtc = clock.UtcNow;
        if (state.History.Count > _options.MaxHistoryTurns)
        {
            state.History.RemoveRange(0, state.History.Count - _options.MaxHistoryTurns);
        }

        await store.SaveAsync(state, ct);
    }

    public void AppendTurn(AgentSessionState state, string role, string content) =>
        state.History.Add(new ConversationTurn { Role = role, Content = content, TimestampUtc = clock.UtcNow });

    /// <summary>Session ids are opaque server-generated tokens; anything else is rejected before touching the store.</summary>
    public static bool IsValidSessionId(string? sessionId) =>
        !string.IsNullOrWhiteSpace(sessionId)
        && sessionId.Length is > 5 and <= 64
        && sessionId.StartsWith("sess_", StringComparison.Ordinal)
        && sessionId.Skip(5).All(char.IsAsciiLetterOrDigit);
}
