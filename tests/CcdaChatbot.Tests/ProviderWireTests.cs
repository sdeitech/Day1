using System.Text.Json;
using CcdaChatbot.Agent;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;

namespace CcdaChatbot.Tests;

/// <summary>
/// Drives the real Anthropic and OllamaSharp clients, built by <see cref="ChatClientFactory"/>
/// exactly as the app builds them, against a local stand-in server. This checks what goes over
/// the wire (model, tools, fallback setting, tool results) without an API key or Ollama.
/// </summary>
public class ProviderWireTests
{
    [Fact]
    public async Task Claude_request_carries_the_model_tools_and_fallback_and_the_tool_loop_completes()
    {
        await using var stub = await StubServer.StartAsync(
            """
            {"id":"msg_01","type":"message","role":"assistant","model":"claude-opus-5-5",
             "content":[{"type":"tool_use","id":"toolu_01","name":"get_section","input":{"section":"medications"}}],
             "stop_reason":"tool_use","stop_sequence":null,"usage":{"input_tokens":120,"output_tokens":30}}
            """,
            """
            {"id":"msg_02","type":"message","role":"assistant","model":"claude-opus-5-5",
             "content":[{"type":"text","text":"She takes Tylenol 500mg as needed (medications)."}],
             "stop_reason":"end_turn","stop_sequence":null,"usage":{"input_tokens":300,"output_tokens":20}}
            """);

        var reply = await AskAsync(new()
        {
            ["AI:Provider"] = "Claude",
            ["AI:Claude:ApiKey"] = "test-key",
            ["AI:Claude:BaseUrl"] = stub.Url,
        }, "What is she taking?");

        Assert.Equal("She takes Tylenol 500mg as needed (medications).", reply.Text);
        Assert.Equal("get_section", Assert.Single(reply.ToolCalls).Name);

        Assert.Equal(2, stub.Requests.Count);
        var first = stub.Requests[0];
        Assert.Equal("/v1/messages", first.Path);
        Assert.Contains("server-side-fallback-2026-07-01", first.Headers["anthropic-beta"].ToString());

        using var body = JsonDocument.Parse(first.Body);
        var root = body.RootElement;
        Assert.Equal("claude-opus-5-5", root.GetProperty("model").GetString());
        Assert.Equal(16000, root.GetProperty("max_tokens").GetInt32());
        Assert.Equal("default", root.GetProperty("fallbacks").GetString());
        Assert.Contains("C-CDA", root.GetProperty("system").ToString());
        Assert.Contains("What is she taking?", root.GetProperty("messages").ToString());
        var tools = root.GetProperty("tools").EnumerateArray().Select(t => t.GetProperty("name").GetString()).ToList();
        Assert.Contains("get_section", tools);
        Assert.Contains("search_record", tools);

        // Second round: the section text went back to Claude as the tool's result.
        using var second = JsonDocument.Parse(stub.Requests[1].Body);
        var secondMessages = second.RootElement.GetProperty("messages").ToString();
        Assert.Contains("tool_result", secondMessages);
        Assert.Contains("Tylenol 500mg", secondMessages);
    }

    [Fact]
    public async Task Ollama_request_carries_the_model_and_tools_and_the_tool_loop_completes()
    {
        await using var stub = await StubServer.StartAsync(
            """{"model":"llama3.1","created_at":"2026-12-11T00:00:00Z","message":{"role":"assistant","content":"","tool_calls":[{"function":{"name":"get_section","arguments":{"section":"medications"}}}]},"done":true,"done_reason":"stop"}""" + "\n",
            """{"model":"llama3.1","created_at":"2026-12-11T00:00:01Z","message":{"role":"assistant","content":"She takes Tylenol 500mg (medications)."},"done":true,"done_reason":"stop"}""" + "\n");

        var reply = await AskAsync(new()
        {
            ["AI:Provider"] = "Ollama",
            ["AI:Ollama:Endpoint"] = stub.Url,
            ["AI:Ollama:Model"] = "llama3.1",
        }, "What is she taking?");

        Assert.Equal("She takes Tylenol 500mg (medications).", reply.Text);
        Assert.Equal("get_section", Assert.Single(reply.ToolCalls).Name);

        Assert.Equal(2, stub.Requests.Count);
        Assert.Equal("/api/chat", stub.Requests[0].Path);
        using var first = JsonDocument.Parse(stub.Requests[0].Body);
        Assert.Equal("llama3.1", first.RootElement.GetProperty("model").GetString());
        Assert.Contains("get_section", first.RootElement.GetProperty("tools").ToString());
        Assert.Equal(8192, first.RootElement.GetProperty("options").GetProperty("num_ctx").GetInt32());
        Assert.Contains("Tylenol 500mg", stub.Requests[1].Body);
    }

    [Fact]
    public async Task Gemini_request_carries_the_key_model_and_tools_and_the_tool_loop_completes()
    {
        await using var stub = await StubServer.StartAsync(
            """
            {"candidates":[{"content":{"role":"model","parts":[{"functionCall":{"name":"get_section","args":{"section":"medications"}}}]},"finishReason":"STOP","index":0}],
             "usageMetadata":{"promptTokenCount":100,"candidatesTokenCount":10,"totalTokenCount":110},"modelVersion":"gemini-2.5-flash"}
            """,
            """
            {"candidates":[{"content":{"role":"model","parts":[{"text":"She takes Tylenol 500mg as needed (medications)."}]},"finishReason":"STOP","index":0}],
             "usageMetadata":{"promptTokenCount":300,"candidatesTokenCount":12,"totalTokenCount":312},"modelVersion":"gemini-2.5-flash"}
            """);

        var reply = await AskAsync(new()
        {
            ["AI:Provider"] = "Gemini",
            ["AI:Gemini:ApiKey"] = "test-key",
            ["AI:Gemini:BaseUrl"] = stub.Url,
        }, "What is she taking?");

        Assert.Equal("She takes Tylenol 500mg as needed (medications).", reply.Text);
        Assert.Equal("get_section", Assert.Single(reply.ToolCalls).Name);

        Assert.Equal(2, stub.Requests.Count);
        var first = stub.Requests[0];
        Assert.EndsWith("/models/gemini-3.5-flash-lite:generateContent", first.Path);
        Assert.Equal("test-key", first.Headers["x-goog-api-key"].ToString());
        Assert.Contains("get_section", first.Body);
        Assert.Contains("C-CDA", first.Body);
        Assert.Contains("What is she taking?", first.Body);
        Assert.Contains("Tylenol 500mg", stub.Requests[1].Body);
    }

    [Fact]
    public async Task Gemini_without_a_key_still_starts_and_explains_on_the_first_question()
    {
        if (Environment.GetEnvironmentVariable("GEMINI_API_KEY") is not null || Environment.GetEnvironmentVariable("GOOGLE_API_KEY") is not null)
            return; // a key in the environment would be used, which is the other path

        var ex = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            AskAsync(new() { ["AI:Provider"] = "Gemini" }, "Anything?"));
        Assert.Equal("No Gemini API key is set.", ex.Message);
    }

    private static Task<AgentReply> AskAsync(Dictionary<string, string?> settings, string question)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
        var (client, _) = ChatClientFactory.Create(config);
        var agent = new CcdaAgent(client, TimeProvider.System);
        return agent.AskAsync(new ChatSession("wire-test", Samples.KatherineJones()), question, default);
    }

    /// <summary>A local HTTP server that answers each request with the next canned body, in order.</summary>
    private sealed class StubServer : IAsyncDisposable
    {
        private readonly WebApplication _app;
        public string Url { get; }
        public List<(string Path, IHeaderDictionary Headers, string Body)> Requests { get; } = [];

        private StubServer(WebApplication app, string url) { _app = app; Url = url; }

        public static async Task<StubServer> StartAsync(params string[] responses)
        {
            var builder = WebApplication.CreateSlimBuilder();
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            var app = builder.Build();
            var queue = new Queue<string>(responses);
            StubServer? server = null;

            app.Run(async ctx =>
            {
                var body = await new StreamReader(ctx.Request.Body).ReadToEndAsync();
                // Copy the headers: Kestrel reuses the request's header collection afterwards.
                var headers = new HeaderDictionary(ctx.Request.Headers.ToDictionary(h => h.Key, h => h.Value));
                lock (server!.Requests) server.Requests.Add((ctx.Request.Path.Value ?? "", headers, body));
                if (!queue.TryDequeue(out var next))
                {
                    ctx.Response.StatusCode = 500;
                    await ctx.Response.WriteAsync("""{"error":"stub ran out of responses"}""");
                    return;
                }
                ctx.Response.ContentType = ctx.Request.Path.StartsWithSegments("/api") ? "application/x-ndjson" : "application/json";
                await ctx.Response.WriteAsync(next.Trim() + (ctx.Request.Path.StartsWithSegments("/api") ? "\n" : ""));
            });

            await app.StartAsync();
            server = new StubServer(app, app.Urls.First());
            return server;
        }

        public async ValueTask DisposeAsync() => await _app.DisposeAsync();
    }
}
