using System.Text;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Options;

namespace TravelAgent.Api.Services.Agent;

public class AnthropicOptions
{
    public const string Section = "Anthropic";

    /// <summary>Set via user-secrets or the Anthropic__ApiKey environment variable — never commit it.</summary>
    public string ApiKey { get; set; } = "";
    public string Model { get; set; } = "claude-sonnet-5-5";
    public int MaxTokens { get; set; } = 2048;
    public string BaseUrl { get; set; } = "https://api.anthropic.com";
}

/// <summary>
/// Minimal client for the Claude Messages API with tool use. Plain HttpClient + System.Text.Json,
/// so there is no SDK dependency. To use a different LLM, implement the same loop against its API.
/// </summary>
public class ClaudeClient(HttpClient http, IOptions<AnthropicOptions> options)
{
    private readonly AnthropicOptions _opt = options.Value;

    public bool IsConfigured => !string.IsNullOrWhiteSpace(_opt.ApiKey);

    public async Task<JsonObject> CreateMessageAsync(string system, JsonArray tools, JsonArray messages, CancellationToken ct = default)
    {
        var body = new JsonObject
        {
            ["model"] = _opt.Model,
            ["max_tokens"] = _opt.MaxTokens,
            ["system"] = system,
            ["tools"] = tools.DeepClone(),
            ["messages"] = messages.DeepClone()
        };

        using var request = new HttpRequestMessage(HttpMethod.Post, $"{_opt.BaseUrl.TrimEnd('/')}/v1/messages");
        request.Headers.Add("x-api-key", _opt.ApiKey);
        request.Headers.Add("anthropic-version", "2023-06-01");
        request.Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json");

        using var response = await http.SendAsync(request, ct);
        var text = await response.Content.ReadAsStringAsync(ct);
        if (!response.IsSuccessStatusCode)
            throw new HttpRequestException($"Claude API returned {(int)response.StatusCode}: {text}");

        return JsonNode.Parse(text)?.AsObject() ?? throw new HttpRequestException("Empty response from Claude API");
    }
}
