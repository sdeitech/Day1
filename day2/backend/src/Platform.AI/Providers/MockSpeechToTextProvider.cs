using Microsoft.Extensions.Options;
using Platform.Application.Abstractions.AI;
using Platform.Application.Configuration;
using Platform.Shared.Primitives;

namespace Platform.AI.Providers;

/// <summary>
/// Mock speech provider. It never fabricates a transcript: if no sample transcript is configured it
/// fails closed and the UI asks the user to type instead.
/// </summary>
public sealed class MockSpeechToTextProvider : ISpeechToTextProvider
{
    private readonly AIOptions _options;

    public MockSpeechToTextProvider(IOptions<AIOptions> options) => _options = options.Value;

    public string ProviderName => "mock-speech";
    public string ModelName => "mock-transcript-v1";
    public bool IsMock => true;
    public bool IsConfigured => !string.IsNullOrWhiteSpace(_options.MockSpeechTranscript);

    public Task<SpeechResult> TranscribeAsync(SpeechRequest request, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();

        if (!IsConfigured)
        {
            throw new BusinessRuleException("speech_not_configured",
                "Speech transcription is not configured. Type the text or review a configured mock transcript.");
        }

        return Task.FromResult(new SpeechResult(_options.MockSpeechTranscript,
            ProviderName, ModelName, true, 0,
            new[]
            {
                "Mock transcription: this text comes from a configured sample, not from speech recognition. Review it before extraction."
            }));
    }
}
