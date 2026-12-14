using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;

namespace Backend.Services.Llm;

/// <summary>Forces the model to answer by calling one function whose arguments follow a JSON schema.</summary>
public interface IStructuredExtractor
{
    Task<string> ExtractAsync(string system, string user, string toolName, string toolDescription, string schemaJson, CancellationToken ct);
}

public class AnthropicExtractor(HttpClient http, IOptions<LlmOptions> options) : IStructuredExtractor
{
    public async Task<string> ExtractAsync(string system, string user, string toolName, string toolDescription, string schemaJson, CancellationToken ct)
    {
        var o = options.Value;
        var baseUrl = string.IsNullOrWhiteSpace(o.BaseUrl) ? "https://api.anthropic.com" : o.BaseUrl.TrimEnd('/');
        var body = new JsonObject
        {
            ["model"] = o.Model,
            ["max_tokens"] = 4000,
            ["system"] = system,
            ["tools"] = new JsonArray(new JsonObject { ["name"] = toolName, ["description"] = toolDescription, ["input_schema"] = JsonNode.Parse(schemaJson) }),
            ["tool_choice"] = new JsonObject { ["type"] = "tool", ["name"] = toolName },
            ["messages"] = new JsonArray(new JsonObject { ["role"] = "user", ["content"] = user }),
        };
        using var req = new HttpRequestMessage(HttpMethod.Post, baseUrl + "/v1/messages")
        { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
        req.Headers.Add("x-api-key", o.ApiKey);
        req.Headers.Add("anthropic-version", "2023-06-01");
        using var resp = await http.SendAsync(req, ct);
        var text = await resp.Content.ReadAsStringAsync(ct);
        if (!resp.IsSuccessStatusCode) throw new InvalidOperationException($"Anthropic API error {(int)resp.StatusCode}: {text}");
        var tu = JsonNode.Parse(text)!["content"]!.AsArray().FirstOrDefault(c => c?["type"]?.ToString() == "tool_use");
        return tu?["input"]?.ToJsonString() ?? throw new InvalidOperationException("Model returned no structured output.");
    }
}

public class OpenAiExtractor(HttpClient http, IOptions<LlmOptions> options) : IStructuredExtractor
{
    public async Task<string> ExtractAsync(string system, string user, string toolName, string toolDescription, string schemaJson, CancellationToken ct)
    {
        var o = options.Value;
        // 1) preferred: force a function call whose arguments follow the schema
        try
        {
            var body = new JsonObject
            {
                ["model"] = o.Model,
                ["messages"] = new JsonArray(
                    new JsonObject { ["role"] = "system", ["content"] = system },
                    new JsonObject { ["role"] = "user", ["content"] = user }),
                ["tools"] = new JsonArray(new JsonObject
                {
                    ["type"] = "function",
                    ["function"] = new JsonObject { ["name"] = toolName, ["description"] = toolDescription, ["parameters"] = JsonNode.Parse(schemaJson) }
                }),
                ["tool_choice"] = new JsonObject { ["type"] = "function", ["function"] = new JsonObject { ["name"] = toolName } },
            };
            var msg = await PostAsync(o, body, ct);
            var args = msg["tool_calls"]?[0]?["function"]?["arguments"]?.ToString();
            if (!string.IsNullOrWhiteSpace(args)) return args;
            var fromText = TryJson(msg["content"]?.ToString());
            if (fromText != null) return fromText;
        }
        catch (HttpRequestException) { throw; }
        catch (InvalidOperationException) { /* host rejected tool_choice - fall through to plain JSON mode */ }

        // 2) fallback (some Llama hosts do not support forced tool calls): ask for a bare JSON object
        var plain = new JsonObject
        {
            ["model"] = o.Model,
            ["temperature"] = 0,
            ["messages"] = new JsonArray(
                new JsonObject { ["role"] = "system", ["content"] = system + "\n\nRespond with ONE JSON object only (no prose, no markdown fences) that follows this JSON schema:\n" + schemaJson },
                new JsonObject { ["role"] = "user", ["content"] = user }),
        };
        var m2 = await PostAsync(o, plain, ct);
        return TryJson(m2["content"]?.ToString()) ?? throw new InvalidOperationException("Model did not return valid JSON.");
    }

    async Task<JsonNode> PostAsync(LlmOptions o, JsonObject body, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, o.OpenAiBaseUrl + "/chat/completions")
        { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", o.ApiKey);
        using var resp = await http.SendAsync(req, ct);
        var text = await resp.Content.ReadAsStringAsync(ct);
        if (!resp.IsSuccessStatusCode) throw new InvalidOperationException($"{o.Provider} API error {(int)resp.StatusCode}: {text}");
        return JsonNode.Parse(text)!["choices"]![0]!["message"]!;
    }

    /// <summary>Pulls the first JSON object out of a model reply (handles ```json fences / stray prose).</summary>
    static string? TryJson(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        var a = text.IndexOf('{'); var b = text.LastIndexOf('}');
        if (a < 0 || b <= a) return null;
        var candidate = text[a..(b + 1)];
        try { JsonNode.Parse(candidate); return candidate; } catch { return null; }
    }
}
