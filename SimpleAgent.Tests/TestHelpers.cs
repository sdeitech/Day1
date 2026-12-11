using System.Net;
using System.Text;
using System.Text.Json;

namespace SimpleAgent.Tests;

/// <summary>A clock frozen at a known instant, in UTC, so date tests are deterministic.</summary>
public sealed class FixedClock(DateTimeOffset now) : TimeProvider
{
    public static readonly DateTimeOffset Default = new(2026, 12, 11, 10, 0, 0, TimeSpan.Zero);
    public FixedClock() : this(Default) { }
    public override DateTimeOffset GetUtcNow() => now;
    public override TimeZoneInfo LocalTimeZone => TimeZoneInfo.Utc;
}

/// <summary>Builds tool input dictionaries the way the agent hands them to tools.</summary>
public static class Input
{
    public static IReadOnlyDictionary<string, JsonElement> Of(object anonymous) =>
        JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(JsonSerializer.Serialize(anonymous))!;

    public static readonly IReadOnlyDictionary<string, JsonElement> Empty = new Dictionary<string, JsonElement>();
}

/// <summary>A request the fake backend received.</summary>
public sealed record RecordedRequest(Uri Uri, string? Authorization, JsonDocument Body);

/// <summary>
/// Stands in for an OpenAI-compatible chat-completions API (OpenAI or Sarvam): returns queued
/// responses in order (repeating the last one once the queue is empty) and records every request.
/// </summary>
public sealed class FakeLlmHandler : HttpMessageHandler
{
    private readonly Queue<Func<HttpResponseMessage>> _responses = new();
    private Func<HttpResponseMessage>? _last;

    public List<RecordedRequest> Requests { get; } = [];

    public FakeLlmHandler Enqueue(Func<HttpResponseMessage> response)
    {
        _responses.Enqueue(response);
        return this;
    }

    public FakeLlmHandler Text(string text) =>
        Enqueue(() => Ok(Completion(new { role = "assistant", content = text }, "stop")));

    public FakeLlmHandler ToolCall(string name, object arguments, string id = "call_01") =>
        RawToolCall(name, JsonSerializer.Serialize(arguments), id);

    /// <summary>Tool call whose arguments string is sent exactly as given (may be invalid JSON).</summary>
    public FakeLlmHandler RawToolCall(string name, string argumentsJson, string id = "call_01") =>
        Enqueue(() => Ok(Completion(new
        {
            role = "assistant",
            content = (string?)null,
            tool_calls = new[] { new { id, type = "function", function = new { name, arguments = argumentsJson } } },
        }, "tool_calls")));

    /// <summary>Tool call the way Gemini 3/4 returns it: with a thought signature in extra_content.</summary>
    public FakeLlmHandler GeminiToolCall(string name, object arguments, string signature, string id = "call_01") =>
        Enqueue(() => Ok(Completion(new
        {
            role = "assistant",
            tool_calls = new[]
            {
                new
                {
                    extra_content = new { google = new { thought_signature = signature } },
                    function = new { arguments = JsonSerializer.Serialize(arguments), name },
                    id,
                    type = "function",
                },
            },
        }, "tool_calls")));

    public FakeLlmHandler ContentFilter() =>
        Enqueue(() => Ok(Completion(new { role = "assistant", content = (string?)null }, "content_filter")));

    public FakeLlmHandler Error(HttpStatusCode status, string type) =>
        Enqueue(() => new HttpResponseMessage(status)
        {
            Content = new StringContent(JsonSerializer.Serialize(new { error = new { message = type, type, code = type } }), Encoding.UTF8, "application/json"),
        });

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var body = request.Content is null ? "{}" : await request.Content.ReadAsStringAsync(cancellationToken);
        Requests.Add(new RecordedRequest(request.RequestUri!, request.Headers.Authorization?.ToString(), JsonDocument.Parse(body)));

        if (_responses.TryDequeue(out var next)) _last = next;
        if (_last is null) throw new InvalidOperationException("No fake response queued.");
        return _last();
    }

    private static object Completion(object message, string finishReason) => new
    {
        id = "chatcmpl-" + Guid.NewGuid().ToString("N")[..8],
        @object = "chat.completion",
        created = 1_765_000_000,
        model = "test-model",
        choices = new[] { new { index = 0, message, finish_reason = finishReason } },
        usage = new { prompt_tokens = 10, completion_tokens = 5, total_tokens = 15 },
    };

    private static HttpResponseMessage Ok(object payload) => new(HttpStatusCode.OK)
    {
        Content = new StringContent(JsonSerializer.Serialize(payload), Encoding.UTF8, "application/json"),
    };
}

/// <summary>A clock tests can move forward.</summary>
public sealed class MutableClock(DateTimeOffset start) : TimeProvider
{
    private DateTimeOffset _now = start;
    public override DateTimeOffset GetUtcNow() => _now;
    public void Advance(TimeSpan by) => _now += by;
}

/// <summary>Minimal IChatClient that runs a callback and counts calls.</summary>
public sealed class StubChatClient(Func<IEnumerable<Microsoft.Extensions.AI.ChatMessage>, Microsoft.Extensions.AI.ChatResponse> respond) : Microsoft.Extensions.AI.IChatClient
{
    public int Calls { get; private set; }

    public Task<Microsoft.Extensions.AI.ChatResponse> GetResponseAsync(IEnumerable<Microsoft.Extensions.AI.ChatMessage> messages, Microsoft.Extensions.AI.ChatOptions? options = null, CancellationToken cancellationToken = default)
    {
        Calls++;
        return Task.FromResult(respond(messages));
    }

    public IAsyncEnumerable<Microsoft.Extensions.AI.ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<Microsoft.Extensions.AI.ChatMessage> messages, Microsoft.Extensions.AI.ChatOptions? options = null, CancellationToken cancellationToken = default) =>
        throw new NotSupportedException();

    public object? GetService(Type serviceType, object? serviceKey = null) => null;

    public void Dispose() { }
}

/// <summary>IHttpClientFactory that always hands out a client over the given handler.</summary>
public sealed class FakeHttpClientFactory(HttpMessageHandler handler) : IHttpClientFactory
{
    public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
}

/// <summary>
/// Offline stand-in for Open-Meteo. Answers geocoding and forecast requests with canned JSON
/// shaped like the real API (captured from live calls), and records the URLs requested.
/// Behaviour can be overridden per test to simulate outages, timeouts or bad data.
/// </summary>
public sealed class FakeOpenMeteo : HttpMessageHandler
{
    public List<Uri> Requests { get; } = [];

    /// <summary>Geocoding "results" array (JSON). null = no "results" property (place not found).</summary>
    public string? GeocodingResults { get; set; } =
        """[{"name":"Nainital","latitude":29.39743,"longitude":79.44686,"country":"India","country_code":"IN","admin1":"Uttarakhand","timezone":"Asia/Kolkata"}]""";

    public string ForecastJson { get; set; } = """
        {"latitude":29.42,"longitude":79.5,"timezone":"Asia/Kolkata",
         "current":{"time":"2026-12-11T15:45","interval":900,"temperature_2m":8.1,"relative_humidity_2m":95,
                    "apparent_temperature":7.2,"precipitation":0.2,"weather_code":53,"wind_speed_10m":1.5},
         "daily":{"time":["2026-12-11","2026-12-12","2026-12-13"],"weather_code":[81,81,45],
                  "temperature_2m_max":[11.9,10.8,9.5],"temperature_2m_min":[2.7,0.8,-3.4],
                  "precipitation_probability_max":[100,99,21]}}
        """;

    /// <summary>Optional override: return a response (or throw) instead of the canned data.</summary>
    public Func<HttpRequestMessage, HttpResponseMessage>? Override { get; set; }

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        Requests.Add(request.RequestUri!);
        if (Override is not null) return Task.FromResult(Override(request));

        var json = request.RequestUri!.Host.StartsWith("geocoding")
            ? (GeocodingResults is null ? """{"generationtime_ms":0.07}""" : $$"""{"results":{{GeocodingResults}}}""")
            : ForecastJson;

        return Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.OK)
        {
            Content = new StringContent(json, System.Text.Encoding.UTF8, "application/json"),
        });
    }
}
