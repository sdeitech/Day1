using System.Net.Http.Headers;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;

namespace Backend.Services.Llm;

/// <summary>Plain (tool-less) text completion for the Anthropic and OpenAI-style protocols (OpenAI, Llama, Ollama...).</summary>
public class TextCompleter(HttpClient http, IOptions<LlmOptions> options)
{
    /// <summary>True when a real LLM is configured (not mock mode and a key is present).</summary>
    public bool Available => !options.Value.UseMockLlm && !string.IsNullOrWhiteSpace(options.Value.ApiKey);

    public string ModelName => options.Value.ModelForExtraction;

    public async Task<string> CompleteAsync(string system, string user, int maxTokens, CancellationToken ct)
    {
        var o = options.Value;
        if (!o.UsesOpenAiProtocol)
        {
            var baseUrl = string.IsNullOrWhiteSpace(o.BaseUrl) ? "https://api.anthropic.com" : o.BaseUrl.TrimEnd('/');
            var body = new JsonObject
            {
                ["model"] = o.ModelForExtraction, ["max_tokens"] = maxTokens, ["temperature"] = 0, ["system"] = system,
                ["messages"] = new JsonArray(new JsonObject { ["role"] = "user", ["content"] = user }),
            };
            using var req = new HttpRequestMessage(HttpMethod.Post, baseUrl + "/v1/messages") { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
            req.Headers.Add("x-api-key", o.ApiKey);
            req.Headers.Add("anthropic-version", "2023-06-01");
            var text = await Send(req, ct);
            return string.Join("\n", JsonNode.Parse(text)!["content"]!.AsArray().Where(c => c?["type"]?.ToString() == "text").Select(c => c!["text"]!.ToString())).Trim();
        }
        else
        {
            var body = new JsonObject
            {
                ["model"] = o.ModelForExtraction, ["temperature"] = 0, ["max_tokens"] = maxTokens,
                ["messages"] = new JsonArray(
                    new JsonObject { ["role"] = "system", ["content"] = system },
                    new JsonObject { ["role"] = "user", ["content"] = user }),
            };
            using var req = new HttpRequestMessage(HttpMethod.Post, o.OpenAiBaseUrl + "/chat/completions") { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", o.ApiKey);
            var text = await Send(req, ct);
            return (JsonNode.Parse(text)!["choices"]![0]!["message"]!["content"]?.ToString() ?? "").Trim();
        }
    }

    async Task<string> Send(HttpRequestMessage req, CancellationToken ct)
    {
        using var resp = await http.SendAsync(req, ct);
        var text = await resp.Content.ReadAsStringAsync(ct);
        if (!resp.IsSuccessStatusCode) throw new InvalidOperationException($"LLM API error {(int)resp.StatusCode}: {text}");
        return text;
    }
}
