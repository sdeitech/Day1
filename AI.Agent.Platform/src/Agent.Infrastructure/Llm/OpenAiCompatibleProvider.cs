using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Agent.Application.Abstractions;
using Microsoft.Extensions.Logging;

namespace Agent.Infrastructure.Llm;

/// <summary>
/// Chat Completions client for any OpenAI-compatible endpoint: OpenAI, Azure OpenAI (v1 API), Google Gemini
/// (OpenAI compatibility layer), Groq, OpenRouter, Ollama, LM Studio. Implements function calling, streaming
/// (SSE), usage tracking and embeddings over plain HTTP – no SDK lock-in.
/// </summary>
public sealed class OpenAiCompatibleProvider(
    string name,
    LlmProviderOptions options,
    IHttpClientFactory httpClientFactory,
    ILogger<OpenAiCompatibleProvider> logger) : ILLMProvider
{
    public const string HttpClientPrefix = "llm:";

    public string Name { get; } = name;
    public string DefaultModel => options.Model;
    public bool IsConfigured => options.Enabled && !string.IsNullOrWhiteSpace(options.BaseUrl) && !string.IsNullOrWhiteSpace(options.Model)
                                && (!options.RequiresApiKey || !string.IsNullOrWhiteSpace(options.ApiKey));
    public bool SupportsEmbeddings => IsConfigured && !string.IsNullOrWhiteSpace(options.EmbeddingModel);
    public string BaseUrl => options.BaseUrl;

    public decimal EstimateCost(LlmUsage usage) =>
        (usage.PromptTokens * options.InputCostPerMillion + usage.CompletionTokens * options.OutputCostPerMillion) / 1_000_000m;

    public Task<LlmResponse> CompleteAsync(LlmRequest request, CancellationToken ct) =>
        WithModelFallbackAsync(request, r => CompleteCoreAsync(r, ct));

    public Task<LlmResponse> StreamAsync(LlmRequest request, Func<string, Task> onTextDelta, CancellationToken ct) =>
        WithModelFallbackAsync(request, r => StreamCoreAsync(r, onTextDelta, ct));

    /// <summary>
    /// On HTTP 429 (quota/rate limit) retries the same request with the configured fallback models of this provider.
    /// Free tiers (e.g. Gemini) meter quotas per model, so this multiplies usable capacity with one key.
    /// </summary>
    private async Task<LlmResponse> WithModelFallbackAsync(LlmRequest request, Func<LlmRequest, Task<LlmResponse>> call)
    {
        var models = new List<string> { request.Model };
        models.AddRange(options.FallbackModels.Where(m => !string.Equals(m, request.Model, StringComparison.OrdinalIgnoreCase)));
        for (var i = 0; ; i++)
        {
            try { return await call(request with { Model = models[i] }); }
            catch (LlmProviderException ex) when (ex.StatusCode == 429 && i < models.Count - 1)
            {
                logger.LogWarning("Model {Model} on {Provider} is rate limited; trying {Next}", models[i], Name, models[i + 1]);
            }
        }
    }

    private async Task<LlmResponse> CompleteCoreAsync(LlmRequest request, CancellationToken ct)
    {
        using var http = CreateRequest("chat/completions", BuildBody(request, stream: false));
        using var response = await SendAsync(http, HttpCompletionOption.ResponseContentRead, ct);
        var json = await response.Content.ReadAsStringAsync(ct);
        return ParseCompletion(json);
    }

    private async Task<LlmResponse> StreamCoreAsync(LlmRequest request, Func<string, Task> onTextDelta, CancellationToken ct)
    {
        using var http = CreateRequest("chat/completions", BuildBody(request, stream: true));
        using var response = await SendAsync(http, HttpCompletionOption.ResponseHeadersRead, ct);
        await using var stream = await response.Content.ReadAsStreamAsync(ct);
        using var reader = new StreamReader(stream, Encoding.UTF8);

        var content = new StringBuilder();
        var calls = new SortedDictionary<int, ToolCallBuilder>();
        LlmUsage? usage = null;
        string? finishReason = null;

        while (await reader.ReadLineAsync(ct) is { } line)
        {
            if (!line.StartsWith("data:", StringComparison.Ordinal)) continue;
            var data = line[5..].Trim();
            if (data == "[DONE]") break;
            if (data.Length == 0) continue;

            JsonNode? chunk;
            try { chunk = JsonNode.Parse(data); }
            catch (JsonException) { continue; }
            if (chunk is null) continue;

            if (chunk["error"] is { } error)
                throw new LlmProviderException(Name, $"Stream error: {Truncate(error.ToJsonString())}", isTransient: true);

            if (chunk["usage"] is JsonObject u) usage = ParseUsage(u);

            if (chunk["choices"] is not JsonArray { Count: > 0 } choices) continue;
            var choice = choices[0]!;
            finishReason = choice["finish_reason"]?.GetValue<string>() ?? finishReason;
            if (choice["delta"] is not JsonObject delta) continue;

            if (delta["content"] is JsonValue textNode && textNode.TryGetValue<string>(out var text) && text.Length > 0)
            {
                content.Append(text);
                await onTextDelta(text);
            }

            if (delta["tool_calls"] is JsonArray toolCalls)
            {
                foreach (var tc in toolCalls)
                {
                    if (tc is null) continue;
                    var index = tc["index"]?.GetValue<int>() ?? calls.Count;
                    if (!calls.TryGetValue(index, out var builder)) calls[index] = builder = new ToolCallBuilder();
                    if (tc["id"]?.GetValue<string>() is { Length: > 0 } id) builder.Id = id;
                    if (tc["function"]?["name"]?.GetValue<string>() is { Length: > 0 } fn) builder.Name = fn;
                    if (tc["extra_content"] is JsonNode extra) builder.ProviderData = extra.ToJsonString();
                    if (tc["function"]?["arguments"] is JsonNode args)
                        builder.Arguments.Append(args.GetValueKind() == JsonValueKind.String ? args.GetValue<string>() : args.ToJsonString());
                }
            }
        }

        var toolCallList = calls.Values.Where(b => !string.IsNullOrEmpty(b.Name))
            .Select((b, i) => new LlmToolCall(string.IsNullOrEmpty(b.Id) ? $"call_{Guid.NewGuid():N}"[..24] : b.Id!, b.Name!, NormalizeArgs(b.Arguments.ToString()), b.ProviderData))
            .ToList();

        usage ??= EstimateUsage(request, content.ToString());
        return new LlmResponse(content.Length > 0 ? content.ToString() : null, toolCallList, usage, finishReason);
    }

    public async Task<IReadOnlyList<float[]>> EmbedAsync(IReadOnlyList<string> inputs, CancellationToken ct)
    {
        if (!SupportsEmbeddings) throw new NotSupportedException($"Provider {Name} has no embedding model configured.");
        var body = new JsonObject
        {
            ["model"] = options.EmbeddingModel,
            ["input"] = new JsonArray([.. inputs.Select(i => (JsonNode)JsonValue.Create(i))]),
        };
        using var http = CreateRequest("embeddings", body);
        using var response = await SendAsync(http, HttpCompletionOption.ResponseContentRead, ct);
        var json = JsonNode.Parse(await response.Content.ReadAsStringAsync(ct));
        var data = json?["data"] as JsonArray ?? throw new LlmProviderException(Name, "Embedding response missing data.", false);
        return [.. data.OrderBy(d => d?["index"]?.GetValue<int>() ?? 0)
            .Select(d => (d?["embedding"] as JsonArray ?? []).Select(v => v!.GetValue<float>()).ToArray())];
    }

    // ------------------------------------------------------------------------------------------

    private JsonObject BuildBody(LlmRequest request, bool stream)
    {
        var messages = new JsonArray();
        foreach (var m in request.Messages)
        {
            var node = new JsonObject { ["role"] = m.Role };
            switch (m.Role)
            {
                case LlmRoles.Assistant when m.ToolCalls is { Count: > 0 }:
                    node["content"] = string.IsNullOrEmpty(m.Content) ? null : m.Content;
                    node["tool_calls"] = new JsonArray([.. m.ToolCalls.Select(ToolCallNode)]);
                    break;
                case LlmRoles.Tool:
                    node["tool_call_id"] = m.ToolCallId;
                    node["content"] = m.Content ?? string.Empty;
                    break;
                default:
                    node["content"] = m.Content ?? string.Empty;
                    break;
            }
            messages.Add(node);
        }

        var body = new JsonObject
        {
            ["model"] = request.Model,
            ["messages"] = messages,
            ["temperature"] = request.Temperature,
        };
        if (request.MaxOutputTokens is { } max) body["max_tokens"] = max;
        if (request.Tools.Count > 0)
        {
            body["tools"] = new JsonArray([.. request.Tools.Select(t => (JsonNode)new JsonObject
            {
                ["type"] = "function",
                ["function"] = new JsonObject
                {
                    ["name"] = t.Name,
                    ["description"] = t.Description,
                    ["parameters"] = t.Parameters.DeepClone(),
                },
            })]);
            body["tool_choice"] = "auto";
        }
        if (stream)
        {
            body["stream"] = true;
            if (options.StreamUsage) body["stream_options"] = new JsonObject { ["include_usage"] = true };
        }
        return body;
    }

    private JsonNode ToolCallNode(LlmToolCall tc)
    {
        var node = new JsonObject
        {
            ["id"] = tc.Id,
            ["type"] = "function",
            ["function"] = new JsonObject { ["name"] = tc.Name, ["arguments"] = NormalizeArgs(tc.ArgumentsJson) },
        };
        if (tc.ProviderData is not null) node["extra_content"] = JsonNode.Parse(tc.ProviderData);
        else if (!string.IsNullOrEmpty(options.MissingThoughtSignature))
            node["extra_content"] = new JsonObject { ["google"] = new JsonObject { ["thought_signature"] = options.MissingThoughtSignature } };
        return node;
    }

    private HttpRequestMessage CreateRequest(string path, JsonObject body)
    {
        var baseUrl = options.BaseUrl.EndsWith('/') ? options.BaseUrl : options.BaseUrl + "/";
        var request = new HttpRequestMessage(HttpMethod.Post, new Uri(new Uri(baseUrl), path))
        {
            Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json"),
        };
        if (!string.IsNullOrWhiteSpace(options.ApiKey))
        {
            if (string.Equals(options.AuthScheme, "api-key", StringComparison.OrdinalIgnoreCase))
                request.Headers.Add("api-key", options.ApiKey);
            else
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", options.ApiKey);
        }
        foreach (var (key, value) in options.Headers) request.Headers.TryAddWithoutValidation(key, value);
        return request;
    }

    private async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, HttpCompletionOption completion, CancellationToken ct)
    {
        if (!IsConfigured) throw new LlmProviderException(Name, $"Provider {Name} is not configured.", isTransient: true);
        var client = httpClientFactory.CreateClient(HttpClientPrefix + Name);
        HttpResponseMessage response;
        try
        {
            response = await client.SendAsync(request, completion, ct);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !ct.IsCancellationRequested)
        {
            throw new LlmProviderException(Name, $"Provider {Name} unreachable: {ex.Message}", isTransient: true, inner: ex);
        }
        catch (Exception ex) when (ex.GetType().Name.Contains("BrokenCircuit") || ex.GetType().Name.Contains("Timeout"))
        {
            throw new LlmProviderException(Name, $"Provider {Name} unavailable: {ex.Message}", isTransient: true, inner: ex);
        }

        if (response.IsSuccessStatusCode) return response;

        var errorBody = await response.Content.ReadAsStringAsync(ct);
        var status = (int)response.StatusCode;
        response.Dispose();
        var transient = response.StatusCode is HttpStatusCode.TooManyRequests or HttpStatusCode.RequestTimeout || status >= 500;
        logger.LogWarning("LLM provider {Provider} returned {Status}: {Body}", Name, status, Truncate(errorBody));
        throw new LlmProviderException(Name, $"Provider {Name} returned HTTP {status}.", transient, status);
    }

    private LlmResponse ParseCompletion(string json)
    {
        var root = JsonNode.Parse(json) ?? throw new LlmProviderException(Name, "Empty response.", true);
        var choice = (root["choices"] as JsonArray)?.FirstOrDefault()
                     ?? throw new LlmProviderException(Name, "Response has no choices.", true);
        var message = choice["message"];
        var content = message?["content"]?.GetValueKind() == JsonValueKind.String ? message["content"]!.GetValue<string>() : null;
        var toolCalls = new List<LlmToolCall>();
        if (message?["tool_calls"] is JsonArray calls)
        {
            foreach (var tc in calls)
            {
                var fn = tc?["function"];
                var fnName = fn?["name"]?.GetValue<string>();
                if (string.IsNullOrEmpty(fnName)) continue;
                var args = fn!["arguments"] is JsonNode a ? (a.GetValueKind() == JsonValueKind.String ? a.GetValue<string>() : a.ToJsonString()) : "{}";
                var id = tc!["id"]?.GetValue<string>();
                toolCalls.Add(new LlmToolCall(string.IsNullOrEmpty(id) ? $"call_{Guid.NewGuid():N}"[..24] : id, fnName, NormalizeArgs(args), tc["extra_content"]?.ToJsonString()));
            }
        }
        var usage = root["usage"] is JsonObject u ? ParseUsage(u) : new LlmUsage(0, 0);
        return new LlmResponse(content, toolCalls, usage, choice["finish_reason"]?.GetValue<string>());
    }

    private static LlmUsage ParseUsage(JsonObject u) =>
        new(u["prompt_tokens"]?.GetValue<int>() ?? 0, u["completion_tokens"]?.GetValue<int>() ?? 0);

    /// <summary>Rough estimate (≈4 chars/token) when a provider does not report usage while streaming.</summary>
    private static LlmUsage EstimateUsage(LlmRequest request, string completion) =>
        new(request.Messages.Sum(m => (m.Content?.Length ?? 0) + 16) / 4, completion.Length / 4);

    private static string NormalizeArgs(string? args) =>
        string.IsNullOrWhiteSpace(args) || args.Trim() == "null" ? "{}" : args;

    private static string Truncate(string value) => value.Length > 500 ? value[..500] : value;

    private sealed class ToolCallBuilder
    {
        public string? Id { get; set; }
        public string? Name { get; set; }
        public StringBuilder Arguments { get; } = new();
        public string? ProviderData { get; set; }
    }
}
