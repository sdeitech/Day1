using System.Diagnostics;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;
using Platform.Application.Abstractions.AI;
using Platform.Application.Configuration;
using Platform.Shared.Primitives;

namespace Platform.AI.Providers;

/// <summary>
/// OpenAI-compatible chat completion adapter. Configure BaseUrl for OpenAI, Azure-compatible
/// gateways or a local server. API keys are read from configuration and are never stored in the DB.
/// </summary>
public sealed class OpenAiCompatibleLlmProvider : ILLMProvider
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    private readonly HttpClient _http;
    private readonly AIOptions _options;

    public OpenAiCompatibleLlmProvider(HttpClient http, IOptions<AIOptions> options)
    {
        _http = http;
        _options = options.Value;
    }

    public string ProviderName => "openai-compatible";
    public string ModelName => _options.Model;
    public bool IsMock => false;
    public bool IsConfigured => !string.IsNullOrWhiteSpace(_options.ApiKey);

    public async Task<LLMCompletion> CompleteStructuredAsync(LLMRequest request,
        CancellationToken cancellationToken)
    {
        if (!IsConfigured)
        {
            throw new ExternalServiceException("provider_not_configured",
                "The AI provider is selected but no API key is configured. Set AI_API_KEY or AI__APIKEY.");
        }

        var stopwatch = Stopwatch.StartNew();
        var endpoint = $"{_options.BaseUrl.TrimEnd('/')}/chat/completions";
        var attempts = Math.Max(1, _options.MaxRetries);

        for (var attempt = 1; attempt <= attempts; attempt++)
        {
            using var message = new HttpRequestMessage(HttpMethod.Post, endpoint);
            message.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _options.ApiKey);
            message.Content = JsonContent.Create(new
            {
                model = _options.Model,
                messages = new object[]
                {
                    new { role = "system", content = request.SystemPrompt },
                    new { role = "user", content = request.UserPrompt }
                },
                temperature = request.Temperature,
                max_tokens = request.MaxTokens,
                response_format = new { type = "json_object" }
            }, options: JsonOptions);

            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(Math.Max(5, _options.TimeoutSeconds)));

            HttpResponseMessage response;
            try
            {
                response = await _http.SendAsync(message, HttpCompletionOption.ResponseContentRead, timeout.Token);
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
            {
                if (attempt == attempts)
                {
                    throw new ExternalServiceException("ai_timeout",
                        "The AI provider did not respond within the configured timeout.", true);
                }

                await Task.Delay(Backoff(attempt), cancellationToken);
                continue;
            }
            catch (HttpRequestException ex)
            {
                if (attempt == attempts)
                {
                    throw new ExternalServiceException("ai_unreachable",
                        "The AI provider could not be reached. Check AI__BASEURL and network access.", true);
                }

                _ = ex;
                await Task.Delay(Backoff(attempt), cancellationToken);
                continue;
            }

            using (response)
            {
                if (response.StatusCode is HttpStatusCode.TooManyRequests or HttpStatusCode.InternalServerError
                    or HttpStatusCode.BadGateway or HttpStatusCode.ServiceUnavailable or
                    HttpStatusCode.GatewayTimeout)
                {
                    if (attempt == attempts)
                    {
                        throw new ExternalServiceException("ai_unavailable",
                            $"The AI provider returned {(int)response.StatusCode}. Try again later.", true);
                    }

                    await Task.Delay(Backoff(attempt), cancellationToken);
                    continue;
                }

                if (!response.IsSuccessStatusCode)
                {
                    var body = await SafeBody(response, cancellationToken);
                    throw new ExternalServiceException("ai_request_failed",
                        $"The AI provider rejected the request ({(int)response.StatusCode}). {body}");
                }

                var payload = await response.Content.ReadFromJsonAsync<ChatResponse>(JsonOptions, cancellationToken);
                var content = payload?.Choices?.FirstOrDefault()?.Message?.Content;
                if (string.IsNullOrWhiteSpace(content))
                {
                    throw new ExternalServiceException("invalid_ai_output", "The AI provider returned an empty response.");
                }

                stopwatch.Stop();
                var promptTokens = payload?.Usage?.PromptTokens;
                var completionTokens = payload?.Usage?.CompletionTokens;
                var cost = CalculateCost(promptTokens, completionTokens);

                return new LLMCompletion(content, ProviderName, _options.Model, false, promptTokens,
                    completionTokens, cost, (int)stopwatch.ElapsedMilliseconds);
            }
        }

        throw new ExternalServiceException("ai_unavailable", "The AI provider is unavailable.", true);
    }

    private decimal? CalculateCost(int? promptTokens, int? completionTokens)
    {
        if (!_options.CostPer1KPromptTokensUsd.HasValue || !_options.CostPer1KCompletionTokensUsd.HasValue)
        {
            return null;
        }

        var prompt = (promptTokens ?? 0) / 1000m * _options.CostPer1KPromptTokensUsd.Value;
        var completion = (completionTokens ?? 0) / 1000m * _options.CostPer1KCompletionTokensUsd.Value;
        return Math.Round(prompt + completion, 6);
    }

    private static TimeSpan Backoff(int attempt) =>
        TimeSpan.FromMilliseconds(Math.Min(4000, 250 * Math.Pow(2, attempt - 1)));

    private static async Task<string> SafeBody(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        try
        {
            var body = await response.Content.ReadAsStringAsync(cancellationToken);
            return body.Length > 300 ? body[..300] : body;
        }
        catch
        {
            return string.Empty;
        }
    }

    private sealed class ChatResponse
    {
        [JsonPropertyName("choices")] public List<Choice>? Choices { get; set; }
        [JsonPropertyName("usage")] public Usage? Usage { get; set; }
    }

    private sealed class Choice
    {
        [JsonPropertyName("message")] public ChatMessage? Message { get; set; }
    }

    private sealed class ChatMessage
    {
        [JsonPropertyName("content")] public string? Content { get; set; }
    }

    private sealed class Usage
    {
        [JsonPropertyName("prompt_tokens")] public int? PromptTokens { get; set; }
        [JsonPropertyName("completion_tokens")] public int? CompletionTokens { get; set; }
    }
}
