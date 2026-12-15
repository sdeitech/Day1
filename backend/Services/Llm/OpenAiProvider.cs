using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;

namespace Backend.Services.Llm;

/// <summary>OpenAI-style Chat Completions with function calling: OpenAI, Meta Llama API, Groq, Together, Ollama...</summary>
public class OpenAiProvider(HttpClient http, IOptions<LlmOptions> options) : ILlmProvider
{
    public string Name => options.Value.Provider.ToLowerInvariant();

    public async Task<string> RunAsync(LlmRun run, CancellationToken ct)
    {
        var o = options.Value;
        var baseUrl = o.OpenAiBaseUrl;

        var tools = new JsonArray();
        foreach (var t in ToolDefinitions.All)
            tools.Add(new JsonObject
            {
                ["type"] = "function",
                ["function"] = new JsonObject { ["name"] = t.Name, ["description"] = t.Description, ["parameters"] = JsonNode.Parse(t.SchemaJson) }
            });

        var messages = new JsonArray { new JsonObject { ["role"] = "system", ["content"] = run.SystemPrompt } };
        foreach (var turn in run.History)
            messages.Add(new JsonObject { ["role"] = turn.Role, ["content"] = turn.Text });

        for (var i = 0; i < o.MaxToolIterations; i++)
        {
            var body = new JsonObject { ["model"] = o.Model, ["messages"] = messages.DeepClone(), ["tools"] = tools.DeepClone() };
            using var req = new HttpRequestMessage(HttpMethod.Post, baseUrl + "/chat/completions")
            { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", o.ApiKey);

            using var resp = await http.SendAsync(req, ct);
            var text = await resp.Content.ReadAsStringAsync(ct);
            if (!resp.IsSuccessStatusCode)
                throw new InvalidOperationException($"OpenAI API error {(int)resp.StatusCode}: {text}");

            var msg = JsonNode.Parse(text)!["choices"]![0]!["message"]!;
            var calls = msg["tool_calls"]?.AsArray();
            if (calls is null || calls.Count == 0)
            {
                var content = (msg["content"]?.ToString() ?? "").Trim();
                // some small models print the tool call as JSON text instead of a real tool call - run it anyway
                if (TryParseTextToolCall(content, out var tName, out var tArgs))
                {
                    var res = await run.Tools.ExecuteAsync(tName, tArgs, run.Context);
                    messages.Add(new JsonObject { ["role"] = "assistant", ["content"] = content });
                    messages.Add(new JsonObject { ["role"] = "user", ["content"] = $"[Result of {tName}]: {res}\nNow continue helping the user. Reply in plain text unless another tool is needed." });
                    continue;
                }
                return content;
            }

            messages.Add(msg.DeepClone());
            foreach (var c in calls)
            {
                var fn = c!["function"]!;
                var output = await run.Tools.ExecuteAsync(fn["name"]!.ToString(), fn["arguments"]?.ToString() ?? "{}", run.Context);
                messages.Add(new JsonObject { ["role"] = "tool", ["tool_call_id"] = c["id"]!.ToString(), ["content"] = output });
            }
        }
        return "Sorry, I couldn't finish that request. Could you try again?";
    }

    static bool TryParseTextToolCall(string content, out string name, out string args)
    {
        name = args = "";
        var a = content.IndexOf('{'); var b = content.LastIndexOf('}');
        if (a < 0 || b <= a) return false;
        try
        {
            if (JsonNode.Parse(content[a..(b + 1)]) is not JsonObject o) return false;
            var n = o["name"]?.ToString();
            if (n is null || !ToolDefinitions.All.Any(t => t.Name == n)) return false;
            name = n;
            args = (o["parameters"] ?? o["arguments"] ?? o["input"])?.ToJsonString() ?? "{}";
            return true;
        }
        catch { return false; }
    }
}
