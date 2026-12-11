using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using BookingAgent.Abstractions;

namespace BookingAgent.Agent;

public class AgentService(
    AnthropicClient llm,
    IBookingProvider provider,
    SessionStore sessions,
    IConfiguration config,
    ILogger<AgentService> log)
{
    private const string BasePrompt = """
        You are a booking assistant. Be brief and friendly.
        Workflow:
        1. Ask for any missing details, one or two questions at a time.
        2. Use search_availability to find real options. Never invent availability or prices.
        3. When you have everything, call prepare_booking. Show the returned summary to the user and ask
           them to confirm with a clear yes.
        4. Only after the user replies with confirmation, call confirm_booking with the token.
        5. Never claim a booking succeeded unless confirm_booking returned success.
        Cancelling: confirm with the user first, then call cancel_booking.
        """;

    private JsonArray BuildTools() => new()
    {
        Tool("search_availability", "Search available options for the booking.", provider.SearchSchema),
        Tool("prepare_booking", "Validate booking details and get a summary to show the user. Does NOT book.", provider.BookingSchema),
        Tool("confirm_booking", "Create the booking. Only call after the user explicitly confirmed the prepared summary.",
            Schema("""{"type":"object","properties":{"token":{"type":"string"}},"required":["token"]}""")),
        Tool("get_booking", "Look up one of the user's bookings.",
            Schema("""{"type":"object","properties":{"booking_id":{"type":"string"}},"required":["booking_id"]}""")),
        Tool("cancel_booking", "Cancel one of the user's bookings after the user confirmed.",
            Schema("""{"type":"object","properties":{"booking_id":{"type":"string"}},"required":["booking_id"]}""")),
    };

    public async Task<string> RunAsync(UserContext user, string sessionId, string userMessage, CancellationToken ct)
    {
        var session = sessions.Get(user.UserId, sessionId);
        session.UserTurns++;
        session.Messages.Add(new JsonObject { ["role"] = "user", ["content"] = userMessage });

        var system = BasePrompt + "\nToday's date: " + DateTime.Today.ToString("yyyy-MM-dd") + "\n\n" + provider.SystemPrompt;
        var tools = BuildTools();
        var maxSteps = config.GetValue("Agent:MaxSteps", 8);

        for (var step = 0; step < maxSteps; step++)
        {
            var response = await llm.CreateMessageAsync(system, session.Messages, tools, ct);
            var content = response["content"]!.AsArray();
            session.Messages.Add(new JsonObject { ["role"] = "assistant", ["content"] = JsonNode.Parse(content.ToJsonString()) });

            var toolUses = content.Where(b => b?["type"]?.ToString() == "tool_use").ToList();
            if (toolUses.Count == 0)
                return string.Join("\n", content.Where(b => b?["type"]?.ToString() == "text").Select(b => b!["text"]!.ToString()));

            var results = new JsonArray();
            foreach (var use in toolUses)
            {
                var name = use!["name"]!.ToString();
                var input = use["input"]?.AsObject() ?? new JsonObject();
                string output; var isError = false;
                try { output = await ExecuteToolAsync(name, input, user, session, ct); }
                catch (Exception ex)
                {
                    log.LogError(ex, "Tool {Tool} failed", name);
                    output = "Tool failed. Tell the user something went wrong and offer to try again or hand off to staff.";
                    isError = true;
                }
                log.LogInformation("Tool {Tool} user={User} args={Args} result={Result}", name, user.UserId, input.ToJsonString(), output);
                results.Add(new JsonObject
                {
                    ["type"] = "tool_result",
                    ["tool_use_id"] = use["id"]!.ToString(),
                    ["content"] = output,
                    ["is_error"] = isError
                });
            }
            session.Messages.Add(new JsonObject { ["role"] = "user", ["content"] = results });
        }
        return "I'm having trouble completing this. Let me connect you with our staff.";
    }

    private async Task<string> ExecuteToolAsync(string name, JsonObject input, UserContext user, Session s, CancellationToken ct)
    {
        switch (name)
        {
            case "search_availability":
                return await provider.SearchAsync(input, user, ct);

            case "prepare_booking":
            {
                var v = await provider.ValidateAsync(input, user, ct);
                if (!v.Ok) return $"Cannot book: {v.Message}";
                var token = Guid.NewGuid().ToString("N")[..12];
                s.Pending = new PendingBooking
                {
                    Details = input, Summary = v.Message, Token = token, PreparedAtUserTurn = s.UserTurns
                };
                return $"Valid. Show this to the user and ask for confirmation: {v.Message} (token: {token})";
            }

            case "confirm_booking":
            {
                var p = s.Pending;
                if (p is null || p.Token != input["token"]?.ToString())
                    return "No matching prepared booking. Call prepare_booking first.";
                // Enforced in code: a NEW user message must exist after the summary was shown.
                if (s.UserTurns <= p.PreparedAtUserTurn)
                    return "Not allowed yet: the user has not replied to the summary. Ask for confirmation and wait.";
                // Re-validate (slot may have been taken meanwhile).
                var v = await provider.ValidateAsync(p.Details, user, ct);
                if (!v.Ok) { s.Pending = null; return $"Cannot book: {v.Message}"; }
                var result = await provider.CreateAsync(p.Details, user, IdempotencyKey(user, p.Details), ct);
                s.Pending = null;
                return result.Message;
            }

            case "get_booking":
                return await provider.GetAsync(input["booking_id"]?.ToString() ?? "", user, ct);

            case "cancel_booking":
                return (await provider.CancelAsync(input["booking_id"]?.ToString() ?? "", user, ct)).Message;

            default:
                return $"Unknown tool {name}";
        }
    }

    private static string IdempotencyKey(UserContext u, JsonObject details)
    {
        var raw = u.UserId + details.ToJsonString();
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw)));
    }

    private static JsonObject Tool(string name, string description, JsonObject schema) => new()
    {
        ["name"] = name, ["description"] = description, ["input_schema"] = JsonNode.Parse(schema.ToJsonString())
    };

    private static JsonObject Schema(string json) => JsonNode.Parse(json)!.AsObject();
}
