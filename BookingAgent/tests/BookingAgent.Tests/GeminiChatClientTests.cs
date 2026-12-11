using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using BookingAgent.Core.Agent;
using BookingAgent.Core.Common;
using BookingAgent.Infrastructure.Ai;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace BookingAgent.Tests;

public class GeminiChatClientTests
{
    private const string Key = "test-key-123";

    private sealed class StubHandler(params (HttpStatusCode Status, string Body)[] responses) : HttpMessageHandler
    {
        private int _next;
        public List<(HttpRequestMessage Request, string Body)> Calls { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Calls.Add((request, request.Content is null ? "" : await request.Content.ReadAsStringAsync(ct)));
            var (status, body) = responses[Math.Min(_next++, responses.Length - 1)];
            return new HttpResponseMessage(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        }
    }

    private static GeminiChatClient Client(StubHandler handler, string? apiKey = Key, int retries = 0) =>
        new(new HttpClient(handler) { BaseAddress = new Uri("https://example.test/v1beta/") },
            Options.Create(new GeminiOptions { ApiKey = apiKey, MaxRetries = retries, RetryDelayMs = 1 }),
            NullLogger<GeminiChatClient>.Instance);

    private static AiRequest Request(params AiMessage[] messages) => new(
        "system prompt",
        [
            new AiToolDefinition("search_doctors", "Find doctors", """{"type":"object","properties":{"specialty":{"type":"string"}},"required":[]}"""),
            new AiToolDefinition("list_my_appointments", "List", """{"type":"object","properties":{},"required":[]}"""),
        ],
        messages);

    private static AiMessage UserText(string text) => new(AiMessage.User, [new AiBlock(AiBlockKind.Text, Text: text)]);

    private static string Ok(string parts, string finish = "STOP") =>
        $$"""{"candidates":[{"content":{"role":"model","parts":{{parts}}},"finishReason":"{{finish}}"}]}""";

    [Fact]
    public async Task Text_reply_is_mapped_and_key_is_sent_in_header_not_url()
    {
        var handler = new StubHandler((HttpStatusCode.OK, Ok("""[{"text":"Hello!"}]""")));
        var response = await Client(handler).CompleteAsync(Request(UserText("hi")), default);

        Assert.Equal(AiStopReason.EndTurn, response.StopReason);
        Assert.Equal("Hello!", Assert.Single(response.Blocks).Text);

        var call = Assert.Single(handler.Calls);
        Assert.Equal(Key, call.Request.Headers.GetValues("x-goog-api-key").Single());
        Assert.DoesNotContain(Key, call.Request.RequestUri!.ToString());
        Assert.EndsWith("models/gemini-2.5-flash:generateContent", call.Request.RequestUri!.AbsolutePath);
    }

    [Fact]
    public async Task Request_carries_system_prompt_tools_and_omits_schema_for_parameterless_tool()
    {
        var handler = new StubHandler((HttpStatusCode.OK, Ok("""[{"text":"ok"}]""")));
        await Client(handler).CompleteAsync(Request(UserText("hi")), default);

        var body = JsonNode.Parse(handler.Calls[0].Body)!;
        Assert.Equal("system prompt", (string)body["systemInstruction"]!["parts"]![0]!["text"]!);
        Assert.Equal("user", (string)body["contents"]![0]!["role"]!);

        var declarations = body["tools"]![0]!["functionDeclarations"]!.AsArray();
        var search = declarations[0]!;
        Assert.NotNull(search["parametersJsonSchema"]);
        Assert.Null(search["parametersJsonSchema"]!["required"]); // empty required list removed
        Assert.Null(declarations[1]!["parametersJsonSchema"]);     // no parameters: Gemini rejects an empty object schema
        Assert.Equal("AUTO", (string)body["toolConfig"]!["functionCallingConfig"]!["mode"]!);
    }

    [Fact]
    public async Task Function_call_becomes_tool_use_with_synthetic_id_and_signature_is_kept()
    {
        var handler = new StubHandler((HttpStatusCode.OK, Ok(
            """[{"functionCall":{"name":"search_doctors","args":{"specialty":"cardiology"}},"thoughtSignature":"SIG"}]""")));
        var response = await Client(handler).CompleteAsync(Request(UserText("find")), default);

        Assert.Equal(AiStopReason.ToolUse, response.StopReason);
        var use = Assert.Single(response.Blocks);
        Assert.Equal(AiBlockKind.ToolUse, use.Kind);
        Assert.Equal("search_doctors", use.ToolName);
        Assert.StartsWith("gem-", use.ToolUseId);
        Assert.Equal("SIG", use.Signature);
        Assert.Equal("cardiology", (string)JsonNode.Parse(use.InputJson!)!["specialty"]!);
    }

    [Fact]
    public async Task History_replays_function_call_and_response_with_name_and_signature_but_without_foreign_thinking()
    {
        var handler = new StubHandler((HttpStatusCode.OK, Ok("""[{"text":"done"}]""")));
        var history = new[]
        {
            UserText("find a cardiologist"),
            new AiMessage(AiMessage.Assistant,
            [
                new AiBlock(AiBlockKind.Thinking, Text: "anthropic thoughts", Signature: "ANTHROPIC-SIG"),
                new AiBlock(AiBlockKind.ToolUse, ToolUseId: "gem-1", ToolName: "search_doctors", InputJson: """{"specialty":"cardiology"}""", Signature: "SIG"),
            ]),
            new AiMessage(AiMessage.User, [new AiBlock(AiBlockKind.ToolResult, Text: """{"doctors":[]}""", ToolUseId: "gem-1")]),
        };
        await Client(handler).CompleteAsync(Request(history), default);

        var contents = JsonNode.Parse(handler.Calls[0].Body)!["contents"]!.AsArray();
        Assert.Equal(3, contents.Count);

        var modelParts = contents[1]!["parts"]!.AsArray();
        var callPart = Assert.Single(modelParts); // the Anthropic thinking block was not replayed
        Assert.Equal("SIG", (string)callPart!["thoughtSignature"]!);
        Assert.Equal("search_doctors", (string)callPart["functionCall"]!["name"]!);
        Assert.Null(callPart["functionCall"]!["id"]); // synthetic ids are never sent to Gemini

        var result = contents[2]!["parts"]![0]!["functionResponse"]!;
        Assert.Equal("search_doctors", (string)result["name"]!);
        Assert.NotNull(result["response"]!["output"]);
    }

    [Fact]
    public async Task Error_tool_result_is_wrapped_as_error()
    {
        var handler = new StubHandler((HttpStatusCode.OK, Ok("""[{"text":"ok"}]""")));
        var history = new[]
        {
            UserText("x"),
            new AiMessage(AiMessage.Assistant, [new AiBlock(AiBlockKind.ToolUse, ToolUseId: "gem-1", ToolName: "search_doctors", InputJson: "{}")]),
            new AiMessage(AiMessage.User, [new AiBlock(AiBlockKind.ToolResult, Text: """{"error":"boom"}""", ToolUseId: "gem-1", IsError: true)]),
        };
        await Client(handler).CompleteAsync(Request(history), default);

        var result = JsonNode.Parse(handler.Calls[0].Body)!["contents"]![2]!["parts"]![0]!["functionResponse"]!;
        Assert.NotNull(result["response"]!["error"]);
        Assert.Null(result["response"]!["output"]);
    }

    [Theory]
    [InlineData("MAX_TOKENS", AiStopReason.MaxTokens)]
    [InlineData("SAFETY", AiStopReason.Refusal)]
    [InlineData("PROHIBITED_CONTENT", AiStopReason.Refusal)]
    [InlineData("MALFORMED_FUNCTION_CALL", AiStopReason.Other)]
    public async Task Finish_reasons_map_to_stop_reasons(string finish, AiStopReason expected)
    {
        var handler = new StubHandler((HttpStatusCode.OK, Ok("""[{"text":"partial"}]""", finish)));
        var response = await Client(handler).CompleteAsync(Request(UserText("hi")), default);
        Assert.Equal(expected, response.StopReason);
    }

    [Fact]
    public async Task Thought_summary_parts_are_dropped()
    {
        var handler = new StubHandler((HttpStatusCode.OK, Ok("""[{"text":"hidden","thought":true},{"text":"visible"}]""")));
        var response = await Client(handler).CompleteAsync(Request(UserText("hi")), default);
        Assert.Equal("visible", Assert.Single(response.Blocks).Text);
    }

    [Fact]
    public async Task Blocked_prompt_is_a_refusal()
    {
        var handler = new StubHandler((HttpStatusCode.OK, """{"promptFeedback":{"blockReason":"SAFETY"}}"""));
        var response = await Client(handler).CompleteAsync(Request(UserText("hi")), default);
        Assert.Equal(AiStopReason.Refusal, response.StopReason);
        Assert.Empty(response.Blocks);
    }

    [Fact]
    public async Task Missing_key_fails_before_any_network_call()
    {
        Environment.SetEnvironmentVariable("GEMINI_API_KEY", null);
        Environment.SetEnvironmentVariable("GOOGLE_API_KEY", null);
        var handler = new StubHandler((HttpStatusCode.OK, Ok("[]")));
        await Assert.ThrowsAsync<AiUnavailableException>(() => Client(handler, apiKey: null).CompleteAsync(Request(UserText("hi")), default));
        Assert.Empty(handler.Calls);
    }

    [Fact]
    public async Task Rate_limit_is_retried_once_then_succeeds()
    {
        var handler = new StubHandler((HttpStatusCode.TooManyRequests, """{"error":{"message":"quota"}}"""), (HttpStatusCode.OK, Ok("""[{"text":"ok"}]""")));
        var response = await Client(handler, retries: 1).CompleteAsync(Request(UserText("hi")), default);
        Assert.Equal("ok", Assert.Single(response.Blocks).Text);
        Assert.Equal(2, handler.Calls.Count);
    }

    [Fact]
    public async Task Persistent_rate_limit_becomes_busy_message_without_leaking_provider_detail()
    {
        var handler = new StubHandler((HttpStatusCode.TooManyRequests, """{"error":{"message":"secret-internal-detail"}}"""));
        var ex = await Assert.ThrowsAsync<AiUnavailableException>(() => Client(handler, retries: 1).CompleteAsync(Request(UserText("hi")), default));
        Assert.Contains("busy", ex.Message);
        Assert.DoesNotContain("secret-internal-detail", ex.Message);
        Assert.DoesNotContain(Key, ex.Message);
        Assert.Equal(2, handler.Calls.Count);
    }

    [Theory]
    [InlineData(HttpStatusCode.BadRequest)]
    [InlineData(HttpStatusCode.Forbidden)]
    public async Task Client_errors_are_not_retried(HttpStatusCode status)
    {
        var handler = new StubHandler((status, """{"error":{"message":"bad"}}"""));
        await Assert.ThrowsAsync<AiUnavailableException>(() => Client(handler, retries: 3).CompleteAsync(Request(UserText("hi")), default));
        Assert.Single(handler.Calls);
    }

    [Fact]
    public async Task Garbage_response_becomes_unavailable()
    {
        var handler = new StubHandler((HttpStatusCode.OK, "not json"));
        await Assert.ThrowsAsync<AiUnavailableException>(() => Client(handler).CompleteAsync(Request(UserText("hi")), default));
    }
}
