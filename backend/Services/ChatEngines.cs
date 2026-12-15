using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using Backend.Models;
using Microsoft.Extensions.Options;

namespace Backend.Services;

public interface IChatEngine
{
    string Name { get; }
    Task<string> RespondAsync(ChatSession session, BusinessDomain domain, string userMessage, TurnContext turn, CancellationToken ct);
}

/// <summary>Builds the system prompt from the database row, so no business logic is hardcoded in code.</summary>
public static class PromptBuilder
{
    public static string Build(BusinessDomain d)
    {
        var fields = DomainSchema.Fields(d);
        var sb = new StringBuilder();
        sb.AppendLine(d.SystemInstructions);
        sb.AppendLine();
        sb.AppendLine($"You are the booking assistant for \"{d.Name}\" ({d.Category}). Your domainId is {d.Id}.");
        sb.AppendLine($"Today is {DateTime.Today:dddd, yyyy-MM-dd}. Resolve relative dates like 'tomorrow' or 'Friday' against it.");
        sb.AppendLine();
        sb.AppendLine("REQUIRED FIELDS (use these exact keys) before a booking can be confirmed:");
        foreach (var f in fields)
            sb.AppendLine($"- {f.Key} ({f.Type}): {f.Label}. {f.Description}");
        sb.AppendLine();
        sb.AppendLine("""
            HOW TO BEHAVE
            1. Be polite, warm and concise. Plain text only - no markdown, no bullet symbols other than '-'.
            2. Ask for missing required fields one or two at a time. Never invent or assume values the user has not given.
            3. Every time the user gives new details, call ValidateBookingDetails with everything known so far
               (dates as yyyy-MM-dd, times as HH:mm 24h). Follow its missingFields / issues.
            4. Use GetDomainCatalogOrSlots to check open slots or catalog items/prices before offering or accepting a choice.
            5. When every field is collected and valid, summarise all details and ask the user to confirm.
            6. Call CreateBooking ONLY after the user explicitly confirms the summary. Then tell them the booking reference.
            7. To cancel or change an existing booking use CancelOrModifyBooking with its reference (e.g. BK-1042). Confirm before cancelling.
            8. If a tool returns an error or issues, explain it simply and help the user fix it.
            9. Stay on topic: you only handle bookings for this business.
            """);
        return sb.ToString();
    }
}

/// <summary>Real LLM engine: Anthropic Messages API with a tool-use loop.</summary>
public class AnthropicChatEngine(IHttpClientFactory httpFactory, IOptions<LlmOptions> options, BookingTools tools) : IChatEngine
{
    public string Name => "live";
    private const int MaxToolRounds = 8;

    public async Task<string> RespondAsync(ChatSession s, BusinessDomain d, string userMessage, TurnContext turn, CancellationToken ct)
    {
        var opt = options.Value;
        var http = httpFactory.CreateClient("llm");
        var rollbackTo = s.Messages.Count;
        s.Messages.Add(new JsonObject { ["role"] = "user", ["content"] = userMessage });

        try
        {
            for (var round = 0; round < MaxToolRounds; round++)
            {   
                var body = new JsonObject
                {
                    ["model"] = opt.Model,
                    ["max_tokens"] = opt.MaxTokens,
                    ["system"] = PromptBuilder.Build(d),
                    ["tools"] = BookingTools.Definitions(),
                    ["messages"] = new JsonArray(s.Messages.Select(m => m.DeepClone()).ToArray())
                };

                using var req = new HttpRequestMessage(HttpMethod.Post, opt.ApiUrl)
                {
                    Content = new StringContent(body.ToJsonString(), Encoding.UTF8, new MediaTypeHeaderValue("application/json"))
                };
                req.Headers.Add("x-api-key", opt.EffectiveKey);
                req.Headers.Add("anthropic-version", "2023-06-01");

                using var resp = await http.SendAsync(req, ct);
                var raw = await resp.Content.ReadAsStringAsync(ct);
                if (!resp.IsSuccessStatusCode)
                {
                    var msg = raw;
                    try { msg = JsonNode.Parse(raw)?["error"]?["message"]?.GetValue<string>() ?? raw; } catch { /* keep raw */ }
                    throw new InvalidOperationException($"LLM API returned {(int)resp.StatusCode}: {msg}");
                }

                var json = JsonNode.Parse(raw)!.AsObject();
                var content = json["content"]!.AsArray();
                s.Messages.Add(new JsonObject { ["role"] = "assistant", ["content"] = content.DeepClone() });

                var toolResults = new JsonArray();
                foreach (var block in content)
                {
                    if (block?["type"]?.GetValue<string>() != "tool_use") continue;
                    var name = block["name"]!.GetValue<string>();
                    var input = block["input"]?.DeepClone() as JsonObject ?? new JsonObject();
                    var result = await tools.ExecuteAsync(name, input, turn);
                    toolResults.Add(new JsonObject
                    {
                        ["type"] = "tool_result",
                        ["tool_use_id"] = block["id"]!.GetValue<string>(),
                        ["content"] = result.ToJsonString()
                    });
                }

                if (toolResults.Count > 0)
                {
                    s.Messages.Add(new JsonObject { ["role"] = "user", ["content"] = toolResults });
                    continue;   // let the model read the tool results
                }

                var text = string.Concat(content
                    .Where(b => b?["type"]?.GetValue<string>() == "text")
                    .Select(b => b!["text"]!.GetValue<string>()));
                return text.Trim();
            }
            return "Sorry, I got stuck while processing that. Could you rephrase?";
        }
        catch
        {
            // never leave a dangling tool_use without a tool_result in the history
            s.Messages.RemoveRange(rollbackTo, s.Messages.Count - rollbackTo);
            throw;
        }
    }
}
