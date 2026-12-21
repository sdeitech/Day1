using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using AgenticForecast.Api.Configuration;
using Microsoft.Extensions.Options;

namespace AgenticForecast.Api.Llm;

public interface ILlmClient
{
    Task<LlmResponse> CompleteAsync(
        IReadOnlyList<ChatMessage> messages,
        IReadOnlyList<ToolDefinition>? tools,
        CancellationToken ct);
}

/// <summary>
/// Calls any OpenAI-compatible /chat/completions endpoint. Configured for Groq
/// (https://api.groq.com/openai/v1, model openai/gpt-oss-120b) through appsettings.
/// </summary>
public sealed class OpenAiCompatibleLlmClient : ILlmClient
{
    private static readonly JsonSerializerOptions Json = new()
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    private readonly HttpClient _http;
    private readonly LlmOptions _options;
    private readonly ILogger<OpenAiCompatibleLlmClient> _logger;

    public OpenAiCompatibleLlmClient(HttpClient http, IOptions<LlmOptions> options, ILogger<OpenAiCompatibleLlmClient> logger)
    {
        _options = options.Value;
        _logger = logger;
        _http = http;
        _http.BaseAddress = new Uri(_options.Endpoint.TrimEnd('/') + "/");
        _http.Timeout = TimeSpan.FromSeconds(_options.TimeoutSeconds);
    }

    public async Task<LlmResponse> CompleteAsync(
        IReadOnlyList<ChatMessage> messages,
        IReadOnlyList<ToolDefinition>? tools,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(_options.ApiKey))
            throw new LlmException("LLM:ApiKey is not set. Use user-secrets or the LLM__ApiKey environment variable.");

        var body = new JsonObject
        {
            ["model"] = _options.Model,
            ["temperature"] = _options.Temperature,
            ["max_completion_tokens"] = _options.MaxTokens,
            ["messages"] = JsonSerializer.SerializeToNode(messages, Json)
        };
        if (tools is { Count: > 0 })
        {
            body["tools"] = JsonSerializer.SerializeToNode(tools, Json);
            body["tool_choice"] = "auto";
        }
        var payload = body.ToJsonString();

        for (var attempt = 1; ; attempt++)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, "chat/completions")
            {
                Content = new StringContent(payload, Encoding.UTF8, "application/json")
            };
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _options.ApiKey);

            using var response = await _http.SendAsync(request, ct);
            var text = await response.Content.ReadAsStringAsync(ct);

            if (response.IsSuccessStatusCode)
                return Parse(text);

            var retryable = response.StatusCode is HttpStatusCode.TooManyRequests
                || (int)response.StatusCode >= 500;
            if (retryable && attempt < _options.MaxRetries)
            {
                var delay = response.Headers.RetryAfter?.Delta ?? TimeSpan.FromSeconds(Math.Pow(2, attempt));
                _logger.LogWarning("LLM call failed with {Status}; retry {Attempt} in {Delay}s",
                    (int)response.StatusCode, attempt, delay.TotalSeconds);
                await Task.Delay(delay, ct);
                continue;
            }

            throw new LlmException($"LLM call failed ({(int)response.StatusCode}): {Truncate(text, 800)}",
                (int)response.StatusCode);
        }
    }

    private static LlmResponse Parse(string text)
    {
        using var doc = JsonDocument.Parse(text);
        var root = doc.RootElement;
        var choice = root.GetProperty("choices")[0];
        var msg = choice.GetProperty("message");

        var message = new ChatMessage
        {
            Role = "assistant",
            Content = msg.TryGetProperty("content", out var c) && c.ValueKind == JsonValueKind.String ? c.GetString() : null
        };

        if (msg.TryGetProperty("tool_calls", out var calls) && calls.ValueKind == JsonValueKind.Array)
        {
            message.ToolCalls = [];
            foreach (var call in calls.EnumerateArray())
            {
                var fn = call.GetProperty("function");
                message.ToolCalls.Add(new ToolCall
                {
                    Id = call.GetProperty("id").GetString() ?? Guid.NewGuid().ToString("N"),
                    Function = new FunctionCall
                    {
                        Name = fn.GetProperty("name").GetString() ?? "",
                        Arguments = fn.TryGetProperty("arguments", out var a) && a.ValueKind == JsonValueKind.String
                            ? a.GetString() ?? "{}"
                            : "{}"
                    }
                });
            }
            if (message.ToolCalls.Count == 0) message.ToolCalls = null;
        }

        var finish = choice.TryGetProperty("finish_reason", out var f) && f.ValueKind == JsonValueKind.String ? f.GetString() : null;

        var usage = new LlmUsage(0, 0);
        if (root.TryGetProperty("usage", out var u))
        {
            usage = new LlmUsage(
                u.TryGetProperty("prompt_tokens", out var p) ? p.GetInt32() : 0,
                u.TryGetProperty("completion_tokens", out var k) ? k.GetInt32() : 0);
        }

        return new LlmResponse(message, finish, usage);
    }

    private static string Truncate(string s, int max) => s.Length <= max ? s : s[..max] + "...";
}
