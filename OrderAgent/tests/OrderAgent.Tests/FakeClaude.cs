using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Anthropic;

namespace OrderAgent.Tests;

/// <summary>
/// A scripted stand-in for the Claude API. Each call to /v1/messages returns the next queued
/// response and records the request body, so tests exercise the real SDK parsing without network.
/// </summary>
public class FakeClaude : HttpMessageHandler
{
    private readonly Queue<(HttpStatusCode Status, string Body)> _responses = new();
    public List<JsonNode> Requests { get; } = [];

    public AnthropicClient CreateClient() => new()
    {
        ApiKey = "test-key",
        MaxRetries = 0,
        HttpClient = new HttpClient(this),
    };

    public FakeClaude ToolUse(string id, string name, object input) =>
        Enqueue("tool_use", new { type = "tool_use", id, name, input });

    public FakeClaude Text(string text) => Enqueue("end_turn", new { type = "text", text });

    /// <summary>Queue a 400 error response.</summary>
    public FakeClaude Fail()
    {
        _responses.Enqueue((HttpStatusCode.BadRequest, JsonSerializer.Serialize(new
        {
            type = "error",
            error = new { type = "invalid_request_error", message = "scripted failure" },
        })));
        return this;
    }

    private FakeClaude Enqueue(string stopReason, params object[] content)
    {
        _responses.Enqueue((HttpStatusCode.OK, JsonSerializer.Serialize(new
        {
            id = $"msg_{_responses.Count + Requests.Count}",
            type = "message",
            role = "assistant",
            model = "claude-opus-5-5",
            content,
            stop_reason = stopReason,
            stop_sequence = (string?)null,
            usage = new { input_tokens = 10, output_tokens = 5 },
        })));
        return this;
    }

    /// <summary>The tool_result blocks in the last user message of request #index.</summary>
    public List<JsonNode> ToolResultsInRequest(int index) =>
        Requests[index]["messages"]!.AsArray().Last()!["content"]!.AsArray()
            .Where(b => b!["type"]!.GetValue<string>() == "tool_result")
            .Select(b => b!)
            .ToList();

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var body = request.Content is null ? "{}" : await request.Content.ReadAsStringAsync(ct);
        Requests.Add(JsonNode.Parse(body)!);

        if (_responses.Count == 0)
            throw new InvalidOperationException($"FakeClaude: no scripted response left for request #{Requests.Count}.");

        var (status, json) = _responses.Dequeue();
        return new HttpResponseMessage(status)
        {
            Content = new StringContent(json, Encoding.UTF8, "application/json"),
        };
    }
}
