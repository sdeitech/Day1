using System.Collections.Concurrent;

namespace AgenticForecast.Api.Agents.Core;

/// <summary>One thing that happened during a run, returned to the caller so the loop is auditable.</summary>
public sealed record TraceStep(
    int Sequence,
    string Agent,
    int Depth,
    string Kind,          // llm_turn | tool_call | delegation | delegation_result | final | limit
    string Summary,
    string? Detail,
    long ElapsedMs);

public sealed class AgentTrace
{
    private readonly ConcurrentQueue<TraceStep> _steps = new();
    private readonly System.Diagnostics.Stopwatch _clock = System.Diagnostics.Stopwatch.StartNew();
    private int _seq;

    public int PromptTokens;
    public int CompletionTokens;
    public int Delegations;

    public void Add(string agent, int depth, string kind, string summary, string? detail = null)
    {
        var seq = Interlocked.Increment(ref _seq);
        var step = new TraceStep(seq, agent, depth, kind, summary, Clip(detail, 2000), _clock.ElapsedMilliseconds);
        _steps.Enqueue(step);
        StepAdded?.Invoke(step);
    }

    /// <summary>Raised for every step, so callers can stream progress while the run is still going.</summary>
    public Action<TraceStep>? StepAdded { get; init; }

    public IReadOnlyList<TraceStep> Steps => _steps.OrderBy(s => s.Sequence).ToList();
    public long ElapsedMs => _clock.ElapsedMilliseconds;

    private static string? Clip(string? s, int max) => s is null || s.Length <= max ? s : s[..max] + "...";
}
