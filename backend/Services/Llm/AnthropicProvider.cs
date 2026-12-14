using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;

namespace Backend.Services.Llm;

/// <summary>Claude Messages API with tool use (function calling).</summary>
public class AnthropicProvider(HttpClient http, IOptions<LlmOptions> options) : ILlmProvider
{
    public string Name => "anthropic";

    public async Task<string> RunAsync(LlmRun run, CancellationToken ct)
    {
        var o = options.Value;
        var baseUrl = string.IsNullOrWhiteSpace(o.BaseUrl) ? "https://api.anthropic.com" : o.BaseUrl.TrimEnd('/');

        var tools = new JsonArray();
        foreach (var t in ToolDefinitions.All)
            tools.Add(new JsonObject { ["name"] = t.Name, ["description"] = t.Description, ["input_schema"] = JsonNode.Parse(t.SchemaJson) });

        var messages = new JsonArray();
        foreach (var turn in run.History)
            messages.Add(new JsonObject { ["role"] = turn.Role, ["content"] = turn.Text });

        for (var i = 0; i < o.MaxToolIterations; i++)
        {
            var body = new JsonObject
            {
                ["model"] = o.Model,
                ["max_tokens"] = 1500,
                ["system"] = run.SystemPrompt,
                ["tools"] = tools.DeepClone(),
                ["messages"] = messages.DeepClone(),
            };
            using var req = new HttpRequestMessage(HttpMethod.Post, baseUrl + "/v1/messages")
            { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
            req.Headers.Add("x-api-key", o.ApiKey);
            req.Headers.Add("anthropic-version", "2023-06-01");

            using var resp = await http.SendAsync(req, ct);
            var text = await resp.Content.ReadAsStringAsync(ct);
            if (!resp.IsSuccessStatusCode)
                throw new InvalidOperationException($"Anthropic API error {(int)resp.StatusCode}: {text}");

            var json = JsonNode.Parse(text)!;
            var content = json["content"]!.AsArray();
            var toolUses = content.Where(c => c?["type"]?.ToString() == "tool_use").ToList();

            if (toolUses.Count == 0 || json["stop_reason"]?.ToString() != "tool_use")
                return string.Join("\n", content.Where(c => c?["type"]?.ToString() == "text").Select(c => c!["text"]!.ToString())).Trim();

            // keep the assistant turn (text + tool_use blocks), then answer every tool call
            messages.Add(new JsonObject { ["role"] = "assistant", ["content"] = content.DeepClone() });
            var results = new JsonArray();
            foreach (var tu in toolUses)
            {
                var output = await run.Tools.ExecuteAsync(tu!["name"]!.ToString(), tu["input"]?.ToJsonString() ?? "{}", run.Context);
                results.Add(new JsonObject { ["type"] = "tool_result", ["tool_use_id"] = tu["id"]!.ToString(), ["content"] = output });
            }
            messages.Add(new JsonObject { ["role"] = "user", ["content"] = results });
        }
        return "Sorry, I couldn't finish that request. Could you try again?";
    }
}
