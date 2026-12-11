using System.Text.Json;

namespace SimpleAgent.Agent.Tools;

/// <summary>Gives the agent the real current date/time (models don't know "today").</summary>
public sealed class DateTimeTool(TimeProvider clock) : IAgentTool
{
    public string Name => "get_current_datetime";

    public string Description =>
        "Get the current server date and time. Use it to resolve relative dates such as 'today', 'tomorrow' or 'next Friday'.";

    public JsonElement ParametersSchema { get; } = ToolInput.Schema();

    public Task<ToolOutcome> ExecuteAsync(IReadOnlyDictionary<string, JsonElement> input, ToolContext context, CancellationToken cancellationToken)
    {
        var now = clock.GetLocalNow();
        return Task.FromResult(ToolOutcome.Ok(new
        {
            iso = now.ToString("yyyy-MM-ddTHH:mm:sszzz"),
            day_of_week = now.DayOfWeek.ToString(),
        }));
    }
}
