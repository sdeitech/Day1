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

/// <summary>Whisper-compatible speech-to-text adapter. Audio is streamed to the provider, never stored by default.</summary>
public sealed class WhisperSpeechToTextProvider : ISpeechToTextProvider
{
    private readonly HttpClient _http;
    private readonly SpeechOptions _options;
    private readonly AIOptions _ai;

    public WhisperSpeechToTextProvider(HttpClient http, IOptions<SpeechOptions> options, IOptions<AIOptions> ai)
    {
        _http = http;
        _options = options.Value;
        _ai = ai.Value;
    }

    public string ProviderName => "whisper-compatible";
    public string ModelName => _options.Model;
    public bool IsMock => false;
    public bool IsConfigured => !string.IsNullOrWhiteSpace(_options.ApiKey);

    public async Task<SpeechResult> TranscribeAsync(SpeechRequest request, CancellationToken cancellationToken)
    {
        if (!IsConfigured)
        {
            throw new ExternalServiceException("provider_not_configured",
                "The speech provider is selected but no API key is configured. Set SPEECH_API_KEY or SPEECH__APIKEY.");
        }

        var stopwatch = Stopwatch.StartNew();
        using var content = new MultipartFormDataContent();
        using var streamContent = new StreamContent(request.Audio);
        streamContent.Headers.ContentType = new MediaTypeHeaderValue(
            string.IsNullOrWhiteSpace(request.ContentType) ? "application/octet-stream" : request.ContentType);
        content.Add(streamContent, "file", string.IsNullOrWhiteSpace(request.FileName) ? "audio.wav" : request.FileName);
        content.Add(new StringContent(_options.Model), "model");
        content.Add(new StringContent("json"), "response_format");

        using var message = new HttpRequestMessage(HttpMethod.Post,
            $"{_options.BaseUrl.TrimEnd('/')}/audio/transcriptions");
        message.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _options.ApiKey);
        message.Content = content;

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(Math.Max(10, _options.TimeoutSeconds)));

        HttpResponseMessage response;
        try
        {
            response = await _http.SendAsync(message, timeout.Token);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new ExternalServiceException("speech_timeout",
                "The speech provider did not respond within the configured timeout.");
        }
        catch (HttpRequestException)
        {
            throw new ExternalServiceException("speech_unreachable",
                "The speech provider could not be reached. Check the speech configuration.");
        }

        using (response)
        {
            if (response.StatusCode is HttpStatusCode.TooManyRequests or HttpStatusCode.ServiceUnavailable)
            {
                throw new ExternalServiceException("speech_unavailable",
                    "The speech provider is temporarily unavailable. Try again later.", true);
            }

            if (!response.IsSuccessStatusCode)
            {
                throw new ExternalServiceException("speech_request_failed",
                    $"The speech provider rejected the request ({(int)response.StatusCode}).");
            }

            var payload = await response.Content.ReadFromJsonAsync<TranscriptResponse>(
                new JsonSerializerOptions(JsonSerializerDefaults.Web), cancellationToken);
            if (string.IsNullOrWhiteSpace(payload?.Text))
            {
                throw new ExternalServiceException("empty_transcript",
                    "The speech provider returned an empty transcript.");
            }

            stopwatch.Stop();
            var warnings = new List<string>();
            if (!string.IsNullOrWhiteSpace(_ai.MockSpeechTranscript))
            {
                warnings.Add("A live speech provider is configured; the mock transcript setting is ignored.");
            }

            return new SpeechResult(payload.Text, ProviderName, _options.Model, false,
                (int)stopwatch.ElapsedMilliseconds, warnings);
        }
    }

    private sealed class TranscriptResponse
    {
        [JsonPropertyName("text")] public string? Text { get; set; }
    }
}
