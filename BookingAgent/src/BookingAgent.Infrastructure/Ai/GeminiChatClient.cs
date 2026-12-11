using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using BookingAgent.Core.Agent;
using BookingAgent.Core.Common;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace BookingAgent.Infrastructure.Ai;

public sealed class GeminiOptions
{
    public const string Section = "Gemini";

    /// <summary>
    /// Google AI Studio key. Keep it in user-secrets or the GEMINI_API_KEY / GOOGLE_API_KEY environment variable, never in a file.
    /// </summary>
    public string? ApiKey { get; set; }
    public string Model { get; set; } = "gemini-2.5-flash";
    public int MaxOutputTokens { get; set; } = 8192;
    public string BaseUrl { get; set; } = "https://generativelanguage.googleapis.com/v1beta/";
    public int TimeoutSeconds { get; set; } = 90;
    /// <summary>Extra attempts after a 429/500/503. Free-tier keys are rate limited, so one short retry is cheap insurance.</summary>
    public int MaxRetries { get; set; } = 1;
    public int RetryDelayMs { get; set; } = 2000;
}

/// <summary>
/// Maps the provider-neutral types to and from the Gemini REST API (generateContent). Works with the free AI Studio tier.
/// The API key travels only in the x-goog-api-key header, never in the URL, so it cannot leak through logs or exceptions.
/// </summary>
public sealed class GeminiChatClient(
    HttpClient http,
    IOptions<GeminiOptions> options,
    ILogger<GeminiChatClient> logger) : IAiChatClient
{
    private const string SyntheticIdPrefix = "gem-";
    private readonly GeminiOptions _opt = options.Value;

    public async Task<AiResponse> CompleteAsync(AiRequest request, CancellationToken ct)
    {
        var apiKey = ResolveApiKey();
        if (apiKey is null)
        {
            logger.LogError("No Gemini API key configured. Set Gemini:ApiKey (user-secrets) or GEMINI_API_KEY.");
            throw new AiUnavailableException("The assistant is not configured. Please contact support.");
        }

        var body = BuildRequest(request).ToJsonString();
        var url = $"models/{Uri.EscapeDataString(_opt.Model)}:generateContent";

        for (var attempt = 0; ; attempt++)
        {
            try
            {
                using var message = new HttpRequestMessage(HttpMethod.Post, url)
                {
                    Content = new StringContent(body, System.Text.Encoding.UTF8, "application/json"),
                };
                message.Headers.Add("x-goog-api-key", apiKey);

                using var response = await http.SendAsync(message, ct);

                if (response.IsSuccessStatusCode)
                {
                    var json = await response.Content.ReadFromJsonAsync<JsonObject>(ct)
                               ?? throw new JsonException("Empty response body.");
                    return ParseResponse(json);
                }

                var status = response.StatusCode;
                var detail = await ReadErrorAsync(response, ct);
                var retryable = status is HttpStatusCode.TooManyRequests or HttpStatusCode.InternalServerError
                                or HttpStatusCode.ServiceUnavailable;
                if (retryable && attempt < _opt.MaxRetries)
                {
                    logger.LogWarning("Gemini returned {Status}; retrying ({Attempt}/{Max})", (int)status, attempt + 1, _opt.MaxRetries);
                    await Task.Delay(_opt.RetryDelayMs, ct);
                    continue;
                }

                logger.LogError("Gemini call failed with {Status}: {Detail}", (int)status, detail);
                throw new AiUnavailableException(
                    status == HttpStatusCode.TooManyRequests
                        ? "The assistant is busy right now. Please try again in a moment."
                        : "The assistant is unavailable right now. Please try again shortly.");
            }
            catch (HttpRequestException ex)
            {
                logger.LogError(ex, "Could not reach Gemini");
                throw new AiUnavailableException("The assistant is unavailable right now. Please try again shortly.", ex);
            }
            catch (TaskCanceledException ex) when (!ct.IsCancellationRequested)
            {
                logger.LogError(ex, "Gemini call timed out after {Seconds}s", _opt.TimeoutSeconds);
                throw new AiUnavailableException("The assistant took too long to answer. Please try again.", ex);
            }
            catch (JsonException ex)
            {
                logger.LogError(ex, "Gemini returned an unreadable response");
                throw new AiUnavailableException("The assistant returned an unexpected response. Please try again.", ex);
            }
        }
    }

    private string? ResolveApiKey()
    {
        var key = _opt.ApiKey;
        if (string.IsNullOrWhiteSpace(key)) key = Environment.GetEnvironmentVariable("GEMINI_API_KEY");
        if (string.IsNullOrWhiteSpace(key)) key = Environment.GetEnvironmentVariable("GOOGLE_API_KEY");
        return string.IsNullOrWhiteSpace(key) ? null : key.Trim();
    }

    private static async Task<string> ReadErrorAsync(HttpResponseMessage response, CancellationToken ct)
    {
        var text = await response.Content.ReadAsStringAsync(ct);
        return text.Length > 500 ? text[..500] : text;
    }

    // ------------------------------------------------------------------ request mapping

    private JsonObject BuildRequest(AiRequest request)
    {
        var root = new JsonObject
        {
            ["systemInstruction"] = new JsonObject { ["parts"] = new JsonArray(new JsonObject { ["text"] = request.System }) },
            ["contents"] = ToContents(request.Messages),
            ["generationConfig"] = new JsonObject { ["maxOutputTokens"] = _opt.MaxOutputTokens },
        };

        var declarations = new JsonArray();
        foreach (var tool in request.Tools) declarations.Add(ToDeclaration(tool));
        if (declarations.Count > 0)
        {
            root["tools"] = new JsonArray(new JsonObject { ["functionDeclarations"] = declarations });
            root["toolConfig"] = new JsonObject { ["functionCallingConfig"] = new JsonObject { ["mode"] = "AUTO" } };
        }
        return root;
    }

    private static JsonObject ToDeclaration(AiToolDefinition def)
    {
        var declaration = new JsonObject { ["name"] = def.Name, ["description"] = def.Description };

        var schema = JsonNode.Parse(def.InputSchemaJson) as JsonObject;
        var hasProperties = schema?["properties"] is JsonObject { Count: > 0 };
        if (schema is not null && hasProperties)
        {
            if (schema["required"] is JsonArray { Count: 0 }) schema.Remove("required");
            declaration["parametersJsonSchema"] = schema;
        }
        // No parameters: omit the schema entirely, Gemini rejects an object schema without properties.
        return declaration;
    }

    private static JsonArray ToContents(IReadOnlyList<AiMessage> messages)
    {
        // functionResponse needs the function name, which the neutral ToolResult block only references by id.
        var namesById = messages.SelectMany(m => m.Blocks)
            .Where(b => b.Kind == AiBlockKind.ToolUse && b.ToolUseId is not null)
            .GroupBy(b => b.ToolUseId!)
            .ToDictionary(g => g.Key, g => g.First().ToolName ?? "");

        var contents = new JsonArray();
        foreach (var message in messages)
        {
            var parts = new JsonArray();
            foreach (var block in message.Blocks)
            {
                var part = ToPart(block, namesById);
                if (part is not null) parts.Add(part);
            }
            if (parts.Count == 0) continue;
            contents.Add(new JsonObject
            {
                ["role"] = message.Role == AiMessage.Assistant ? "model" : "user",
                ["parts"] = parts,
            });
        }
        return contents;
    }

    private static JsonObject? ToPart(AiBlock block, Dictionary<string, string> namesById)
    {
        JsonObject? part;
        switch (block.Kind)
        {
            case AiBlockKind.Text:
                if (string.IsNullOrEmpty(block.Text)) return null;
                part = new JsonObject { ["text"] = block.Text };
                break;

            case AiBlockKind.ToolUse:
            {
                var call = new JsonObject
                {
                    ["name"] = block.ToolName ?? "",
                    ["args"] = ParseObject(block.InputJson),
                };
                if (HasProviderId(block.ToolUseId)) call["id"] = block.ToolUseId;
                part = new JsonObject { ["functionCall"] = call };
                break;
            }

            case AiBlockKind.ToolResult:
            {
                var payload = ParseNode(block.Text);
                var response = new JsonObject { [block.IsError ? "error" : "output"] = payload };
                var result = new JsonObject
                {
                    ["name"] = block.ToolUseId is not null && namesById.TryGetValue(block.ToolUseId, out var n) ? n : "",
                    ["response"] = response,
                };
                if (HasProviderId(block.ToolUseId)) result["id"] = block.ToolUseId;
                return new JsonObject { ["functionResponse"] = result };
            }

            // Thinking blocks belong to another provider (Anthropic signatures are meaningless to Gemini): never replay them.
            default:
                return null;
        }

        // Gemini 3 requires the signature of a function-call part to come back unchanged; harmless elsewhere.
        if (!string.IsNullOrEmpty(block.Signature)) part["thoughtSignature"] = block.Signature;
        return part;
    }

    private static bool HasProviderId(string? id) => !string.IsNullOrEmpty(id) && !id.StartsWith(SyntheticIdPrefix, StringComparison.Ordinal);

    private static JsonObject ParseObject(string? json) => ParseNode(json) as JsonObject ?? new JsonObject();

    private static JsonNode? ParseNode(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return new JsonObject();
        try { return JsonNode.Parse(json); }
        catch (JsonException) { return JsonValue.Create(json); } // a non-JSON tool result is still passed on as text
    }

    // ------------------------------------------------------------------ response mapping

    private AiResponse ParseResponse(JsonObject json)
    {
        var candidate = (json["candidates"] as JsonArray)?.FirstOrDefault() as JsonObject;
        if (candidate is null)
        {
            // No candidate means the prompt itself was blocked (promptFeedback.blockReason).
            var blocked = json["promptFeedback"]?["blockReason"]?.GetValue<string>();
            logger.LogWarning("Gemini returned no candidate (blockReason: {Reason})", blocked ?? "none");
            return new AiResponse([], blocked is null ? AiStopReason.Other : AiStopReason.Refusal);
        }

        var blocks = new List<AiBlock>();
        var parts = (candidate["content"]?["parts"] as JsonArray) ?? [];
        foreach (var node in parts)
        {
            if (node is not JsonObject part) continue;
            if (part["thought"]?.GetValue<bool>() == true) continue; // thought summaries are never shown or stored

            var signature = part["thoughtSignature"]?.GetValue<string>();
            if (part["functionCall"] is JsonObject call)
            {
                var id = call["id"]?.GetValue<string>();
                blocks.Add(new AiBlock(
                    AiBlockKind.ToolUse,
                    ToolUseId: string.IsNullOrEmpty(id) ? SyntheticIdPrefix + Guid.NewGuid().ToString("N") : id,
                    ToolName: call["name"]?.GetValue<string>(),
                    InputJson: (call["args"] ?? new JsonObject()).ToJsonString(),
                    Signature: signature));
            }
            else if (part["text"] is JsonNode text)
            {
                blocks.Add(new AiBlock(AiBlockKind.Text, Text: text.GetValue<string>(), Signature: signature));
            }
        }

        var finish = candidate["finishReason"]?.GetValue<string>();
        var stop = blocks.Any(b => b.Kind == AiBlockKind.ToolUse)
            ? AiStopReason.ToolUse
            : finish switch
            {
                "STOP" or null => AiStopReason.EndTurn,
                "MAX_TOKENS" => AiStopReason.MaxTokens,
                "SAFETY" or "PROHIBITED_CONTENT" or "BLOCKLIST" or "SPII" or "RECITATION" or "IMAGE_SAFETY" => AiStopReason.Refusal,
                _ => AiStopReason.Other,
            };
        return new AiResponse(blocks, stop);
    }
}
