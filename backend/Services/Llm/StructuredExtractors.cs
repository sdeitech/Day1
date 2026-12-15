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
            ["model"] = o.ModelForExtraction,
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
        // Llama hosts (Ollama, Groq, ...) handle response_format/json_schema best and often mishandle forced tool_choice;
        // OpenAI itself prefers the forced function call. Each mode is tried in turn until one gives valid JSON.
        var modes = o.Provider.Equals("Llama", StringComparison.OrdinalIgnoreCase)
            ? new[] { "schema", "tool", "plain" } : new[] { "tool", "schema", "plain" };
        Exception? last = null;
        foreach (var mode in modes)
        {
            try
            {
                var json = await TryAsync(mode, o, system, user, toolName, toolDescription, schemaJson, ct);
                if (json != null) return json;
            }
            catch (InvalidOperationException e) { last = e; /* host rejected this mode - try the next */ }
        }
        throw last ?? new InvalidOperationException("Model did not return valid JSON.");
    }

    async Task<string?> TryAsync(string mode, LlmOptions o, string system, string user, string toolName, string toolDescription, string schemaJson, CancellationToken ct)
    {
        var sys = mode == "tool" ? system
            : system + "\n\nReturn ONE JSON object containing the extracted VALUES (not the schema itself). Omit fields that are not stated. No prose, no markdown fences." +
              (mode == "plain" ? "\nField definitions (JSON schema):\n" + schemaJson : "");
        var body = new JsonObject
        {
            ["model"] = o.ModelForExtraction,
            ["temperature"] = 0,
            ["messages"] = new JsonArray(
                new JsonObject { ["role"] = "system", ["content"] = sys },
                new JsonObject { ["role"] = "user", ["content"] = user }),
        };
        if (mode == "tool")
        {
            body["tools"] = new JsonArray(new JsonObject
            {
                ["type"] = "function",
                ["function"] = new JsonObject { ["name"] = toolName, ["description"] = toolDescription, ["parameters"] = JsonNode.Parse(schemaJson) }
            });
            body["tool_choice"] = new JsonObject { ["type"] = "function", ["function"] = new JsonObject { ["name"] = toolName } };
        }
        else if (mode == "schema")
        {
            body["response_format"] = new JsonObject
            {
                ["type"] = "json_schema",
                ["json_schema"] = new JsonObject { ["name"] = toolName, ["schema"] = JsonNode.Parse(schemaJson), ["strict"] = false }
            };
        }

        var msg = await PostAsync(o, body, ct);
        var args = mode == "tool" ? msg["tool_calls"]?[0]?["function"]?["arguments"]?.ToString() : null;
        var json = TryJson(args) ?? TryJson(msg["content"]?.ToString());
        return json != null && !LooksLikeSchema(json) ? json : null;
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

    /// <summary>Small models sometimes echo the schema back instead of filling it in.</summary>
    static bool LooksLikeSchema(string json) =>
        JsonNode.Parse(json) is JsonObject j && j["properties"] is JsonObject && j["type"]?.ToString() == "object";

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
