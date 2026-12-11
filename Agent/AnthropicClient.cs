using System.Net.Http.Json;
using System.Text.Json.Nodes;

namespace BookingAgent.Agent;

/// <summary>Thin wrapper over the Anthropic Messages API (https://api.anthropic.com/v1/messages).</summary>
public class AnthropicClient(HttpClient http, IConfiguration config)
{
    public async Task<JsonObject> CreateMessageAsync(string system, JsonArray messages, JsonArray tools, CancellationToken ct)
    {
        var body = new JsonObject
        {
            ["model"] = config["Agent:Model"] ?? "claude-sonnet-4-6",
            ["max_tokens"] = 1024,
            ["system"] = system,
            ["tools"] = JsonNode.Parse(tools.ToJsonString()),
            ["messages"] = JsonNode.Parse(messages.ToJsonString()),
        };

        using var req = new HttpRequestMessage(HttpMethod.Post, "https://api.anthropic.com/v1/messages")
        {
            Content = JsonContent.Create(body)
        };
        req.Headers.Add("x-api-key", config["Anthropic:ApiKey"]);
        req.Headers.Add("anthropic-version", "2023-06-01");

        using var res = await http.SendAsync(req, ct);
        var text = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode)
            throw new HttpRequestException($"Anthropic API error {(int)res.StatusCode}: {text}");
        return JsonNode.Parse(text)!.AsObject();
    }
}
