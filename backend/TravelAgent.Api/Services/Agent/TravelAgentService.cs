using System.Text;
using System.Text.Json.Nodes;
using TravelAgent.Api.Data;
using TravelAgent.Api.Models;

namespace TravelAgent.Api.Services.Agent;

/// <summary>
/// The AI agent: sends the conversation to Claude with our tools, runs whatever tools Claude asks for,
/// feeds the results back, and repeats until Claude produces a final answer.
/// </summary>
public class TravelAgentService(ClaudeClient claude, AgentTools tools, ILogger<TravelAgentService> logger)
{
    private const int MaxToolRounds = 8;
    private static readonly JsonArray ToolDefinitions = AgentTools.Definitions();

    public bool IsEnabled => claude.IsConfigured;

    public async Task<ChatResponse> ChatAsync(ChatRequest request, CancellationToken ct = default)
    {
        if (!claude.IsConfigured)
        {
            return new ChatResponse(
                "The AI chat isn't switched on yet — add an Anthropic API key to the backend " +
                "(see README: `dotnet user-secrets set \"Anthropic:ApiKey\" \"<your key>\"`). " +
                "The **Smart Search** tab works without a key.",
                [], null, false);
        }

        var messages = BuildHistory(request.Messages);
        if (messages.Count == 0)
            return new ChatResponse("Tell me where you're flying from, your budget and what kind of weather you'd like!", [], null, true);

        var toolsUsed = new List<string>();
        RecommendationResponse? lastRecommendations = null;

        for (int round = 0; round < MaxToolRounds; round++)
        {
            var response = await claude.CreateMessageAsync(SystemPrompt(), ToolDefinitions, messages, ct);
            var content = response["content"]?.AsArray() ?? new JsonArray();
            messages.Add(new JsonObject { ["role"] = "assistant", ["content"] = content.DeepClone() });

            if (response["stop_reason"]?.GetValue<string>() != "tool_use")
                return new ChatResponse(ExtractText(content), toolsUsed, lastRecommendations, true);

            var results = new JsonArray();
            foreach (var block in content.OfType<JsonObject>().Where(b => b["type"]?.GetValue<string>() == "tool_use"))
            {
                var id = block["id"]!.GetValue<string>();
                var name = block["name"]!.GetValue<string>();
                var input = block["input"] as JsonObject ?? new JsonObject();
                logger.LogInformation("Agent calling tool {Tool} with {Input}", name, input.ToJsonString());

                var result = await tools.ExecuteAsync(name, input, ct);
                toolsUsed.Add(name);
                if (result.Recommendations is not null) lastRecommendations = result.Recommendations;

                results.Add(new JsonObject
                {
                    ["type"] = "tool_result",
                    ["tool_use_id"] = id,
                    ["content"] = result.Content,
                    ["is_error"] = result.IsError
                });
            }
            messages.Add(new JsonObject { ["role"] = "user", ["content"] = results });
        }

        return new ChatResponse("Sorry, I couldn't finish planning that — could you narrow the request a little?",
            toolsUsed, lastRecommendations, true);
    }

    /// <summary>Keep the last 20 text turns, starting with a user turn (the API requires that).</summary>
    private static JsonArray BuildHistory(IEnumerable<ChatMessage> history)
    {
        var turns = history
            .Where(m => !string.IsNullOrWhiteSpace(m.Content))
            .Select(m => (Role: m.Role.Equals("assistant", StringComparison.OrdinalIgnoreCase) ? "assistant" : "user", m.Content))
            .TakeLast(20)
            .SkipWhile(m => m.Role != "user")
            .ToList();

        var arr = new JsonArray();
        foreach (var (role, text) in turns)
        {
            // Merge consecutive turns from the same role.
            if (arr.Count > 0 && arr[^1]!["role"]!.GetValue<string>() == role)
            {
                arr[^1]!["content"] = arr[^1]!["content"]!.GetValue<string>() + "\n\n" + text;
                continue;
            }
            arr.Add(new JsonObject { ["role"] = role, ["content"] = text });
        }
        return arr;
    }

    private static string ExtractText(JsonArray content)
    {
        var sb = new StringBuilder();
        foreach (var block in content.OfType<JsonObject>())
            if (block["type"]?.GetValue<string>() == "text")
                sb.AppendLine(block["text"]?.GetValue<string>());
        var text = sb.ToString().Trim();
        return text.Length > 0 ? text : "I couldn't come up with an answer — please try rephrasing.";
    }

    private static string SystemPrompt()
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var origins = string.Join(", ", DestinationCatalog.Origins.Select(o => $"{o.Code} ({o.City})"));
        var destinations = string.Join("\n", DestinationCatalog.Destinations.Select(d =>
            $"- {d.Code}: {d.City}, {d.Country} [{string.Join(", ", d.Tags)}]"));

        return $"""
            You are "Yatra", a friendly travel-planning assistant for travellers starting in India.
            Today's date is {today:yyyy-MM-dd} ({today:dddd}). All money is in Indian Rupees (₹).

            Your job: suggest the best destinations for the user's weather/temperature preference and budget,
            and the best flight and hotel options for them.

            Rules:
            - ALWAYS use the tools for weather, prices, flights and hotels. Never make up numbers.
            - If the user hasn't picked a destination, call recommend_destinations.
            - If details are missing, assume sensible defaults and say what you assumed in one line:
              origin DEL, 2 travellers, a 5-night trip starting about 30 days from today, weather "any".
              Only ask a question if the budget is completely unknown and it truly matters.
            - Turn relative dates ("next month", "Christmas", "this weekend") into real dates from today's date.
            - Flight and hotel results are sample estimates; booking isn't available yet. Mention this briefly once.
            - Format answers in concise Markdown: a short intro, then for each pick a bold heading with the city,
              weather, estimated total cost, best flight and recommended hotel, and why it fits. Keep it skimmable.

            Departure airports available: {origins}
            Destinations available:
            {destinations}
            """;
    }
}
