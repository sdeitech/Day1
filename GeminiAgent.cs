using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace AppointmentAgent;

/// <summary>
/// Runs the booking chat on Google Gemini through its REST API (generateContent with function calling).
/// Needs the GEMINI_API_KEY environment variable (a key from Google AI Studio).
/// </summary>
public sealed class GeminiAgent : IBookingAgent
{
    private const string BaseUrl = "https://generativelanguage.googleapis.com/v1beta/models/";
    private const int MaxAttempts = 4;

    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(90) };
    private readonly BookingConfig _config;
    private readonly BookingService _booking;
    private readonly BookingTools _tools;
    private readonly string _model;
    private readonly JsonArray _toolDefs;
    private readonly List<JsonNode> _contents = [];

    public GeminiAgent(BookingConfig config, BookingService booking, BookingTools tools, string apiKey)
    {
        _config = config;
        _booking = booking;
        _tools = tools;
        _model = string.IsNullOrWhiteSpace(config.GeminiModel) ? "gemini-3.5-flash-lite" : config.GeminiModel.Trim();
        _http.DefaultRequestHeaders.Add("x-goog-api-key", apiKey);
        _http.DefaultRequestHeaders.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

        var declarations = new JsonArray();
        foreach (var spec in BookingTools.Specs)
        {
            var props = new JsonObject();
            foreach (var (name, description) in spec.Properties)
                props[name] = new JsonObject { ["type"] = "string", ["description"] = description };

            var parameters = new JsonObject { ["type"] = "object", ["properties"] = props };
            if (spec.Required.Length > 0)
                parameters["required"] = new JsonArray(spec.Required.Select(r => (JsonNode)JsonValue.Create(r)!).ToArray());

            declarations.Add(new JsonObject
            {
                ["name"] = spec.Name,
                ["description"] = spec.Description,
                ["parameters"] = parameters,
            });
        }
        _toolDefs = new JsonArray { new JsonObject { ["functionDeclarations"] = declarations } };
    }

    public string DisplayName => $"Gemini ({_model})";

    public async Task RunTurn(string userText)
    {
        int checkpoint = _contents.Count;
        _contents.Add(new JsonObject
        {
            ["role"] = "user",
            ["parts"] = new JsonArray { new JsonObject { ["text"] = userText } },
        });
        try
        {
            await RunLoop();
        }
        catch (Exception ex)
        {
            // Roll back so the conversation stays valid for the next message.
            _contents.RemoveRange(checkpoint, _contents.Count - checkpoint);
            throw ex switch
            {
                TurnAbortedException t => t,
                HttpRequestException or TaskCanceledException =>
                    new TurnAbortedException($"Network problem reaching Gemini: {ex.Message}"),
                _ => ex,
            };
        }
    }

    private async Task RunLoop()
    {
        for (int round = 0; round < AgentCommon.MaxToolRoundsPerTurn; round++)
        {
            var response = await Send();

            if (response["candidates"] is not JsonArray { Count: > 0 } candidates)
            {
                var blockReason = response["promptFeedback"]?["blockReason"]?.GetValue<string>();
                throw new TurnAbortedException(blockReason is null
                    ? "Gemini returned an empty reply. Please try again."
                    : "Sorry, I can't help with that request.");
            }

            var candidate = candidates[0]!;
            var finish = candidate["finishReason"]?.GetValue<string>() ?? "";
            var content = candidate["content"];
            var parts = content?["parts"] as JsonArray ?? [];

            var calls = new List<JsonNode>();
            var reply = new StringBuilder();
            foreach (var part in parts)
            {
                if (part is null || part["thought"]?.GetValue<bool>() == true) continue;
                if (part["functionCall"] is { } call) calls.Add(call);
                else if (part["text"]?.GetValue<string>() is { } text) reply.Append(text);
            }
            // Gemini may split one reply across several text parts; print it as one message.
            if (!string.IsNullOrWhiteSpace(reply.ToString())) AgentCommon.WriteAgent(reply.ToString());

            switch (finish)
            {
                case "SAFETY" or "PROHIBITED_CONTENT" or "BLOCKLIST" or "SPII" or "RECITATION":
                    throw new TurnAbortedException("Sorry, I can't help with that request.");
                case "MALFORMED_FUNCTION_CALL" or "UNEXPECTED_TOOL_CALL":
                    throw new TurnAbortedException("The assistant made a mistake calling a tool. Please send your message again.");
                case "MAX_TOKENS" when calls.Count > 0:
                    throw new TurnAbortedException("The reply was cut off. Please try again.");
            }

            if (content is null) return;

            // Echo the model's turn back exactly as received - it carries "thoughtSignature" fields
            // that Gemini needs on the next request.
            _contents.Add(content.DeepClone());

            if (calls.Count == 0) return;

            // Run every function call and send all results back in ONE user turn.
            var responseParts = new JsonArray();
            foreach (var call in calls)
            {
                var name = call["name"]?.GetValue<string>() ?? "";
                var args = call["args"] is JsonObject a
                    ? JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(a.ToJsonString())!
                    : new Dictionary<string, JsonElement>();

                var (resultJson, _) = _tools.Execute(name, args);

                var functionResponse = new JsonObject
                {
                    ["name"] = name,
                    ["response"] = JsonNode.Parse(resultJson),   // tool results are JSON objects
                };
                if (call["id"]?.GetValue<string>() is { } id) functionResponse["id"] = id;
                responseParts.Add(new JsonObject { ["functionResponse"] = functionResponse });
            }
            _contents.Add(new JsonObject { ["role"] = "user", ["parts"] = responseParts });
        }

        throw new TurnAbortedException("That took too many steps. Could you rephrase or simplify the request?");
    }

    /// <summary>POSTs the conversation to generateContent, retrying on temporary errors (429/500/503).</summary>
    private async Task<JsonNode> Send()
    {
        var body = new JsonObject
        {
            ["systemInstruction"] = new JsonObject
            {
                ["parts"] = new JsonArray { new JsonObject { ["text"] = AgentCommon.BuildSystemPrompt(_config, _booking.Now) } },
            },
            ["contents"] = new JsonArray(_contents.Select(c => c.DeepClone()).ToArray()),
            ["tools"] = _toolDefs.DeepClone(),
        };
        var json = body.ToJsonString();
        var url = $"{BaseUrl}{Uri.EscapeDataString(_model)}:generateContent";

        for (int attempt = 1; ; attempt++)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, url)
            {
                Content = new StringContent(json, Encoding.UTF8, "application/json"),
            };
            using var reply = await _http.SendAsync(request);
            var text = await reply.Content.ReadAsStringAsync();

            if (reply.IsSuccessStatusCode)
                return JsonNode.Parse(text) ?? throw new TurnAbortedException("Gemini returned an unreadable reply.");

            var status = (int)reply.StatusCode;
            bool temporary = reply.StatusCode is HttpStatusCode.TooManyRequests or HttpStatusCode.ServiceUnavailable
                             or HttpStatusCode.InternalServerError or HttpStatusCode.GatewayTimeout;
            if (temporary && attempt < MaxAttempts)
            {
                await Task.Delay(TimeSpan.FromSeconds(Math.Pow(2, attempt)));   // 2s, 4s, 8s
                continue;
            }

            string? message = null;
            try { message = JsonNode.Parse(text)?["error"]?["message"]?.GetValue<string>(); } catch (JsonException) { }
            message ??= reply.ReasonPhrase;

            throw new TurnAbortedException(status switch
            {
                400 when message?.Contains("API key", StringComparison.OrdinalIgnoreCase) == true =>
                    "Gemini rejected the API key. Check GEMINI_API_KEY.",
                401 or 403 => $"Gemini rejected the API key ({message}). Check GEMINI_API_KEY.",
                404 => $"Gemini model \"{_model}\" was not found. Change GeminiModel in booking-config.json.",
                429 => "Gemini quota or rate limit reached. Wait a minute and try again.",
                503 => "Gemini is busy right now. Wait a moment and send your message again.",
                _ => $"Gemini API error {status}: {message}",
            });
        }
    }
}
