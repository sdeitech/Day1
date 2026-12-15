using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;
using Platform.Application.Abstractions.AI;
using Platform.Application.Abstractions.Persistence;
using Platform.Application.Abstractions.Security;
using Platform.Application.Configuration;
using Platform.Application.DTOs;
using Platform.Domain.AI;
using Platform.Domain.Common;
using Platform.Shared.Primitives;

namespace Platform.Application.Services;

public sealed class SpeechToTextService : ISpeechToTextService
{
    private readonly ISpeechToTextProvider _provider;
    private readonly IApplicationDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly SpeechOptions _options;

    public SpeechToTextService(ISpeechToTextProvider provider, IApplicationDbContext db, ICurrentUser currentUser,
        IOptions<SpeechOptions> options)
    {
        _provider = provider;
        _db = db;
        _currentUser = currentUser;
        _options = options.Value;
    }

    public async Task<TranscriptionResponse> TranscribeAsync(Stream audio, string fileName, string contentType,
        long lengthBytes, WorkflowType workflow, CancellationToken cancellationToken)
    {
        if (lengthBytes <= 0)
        {
            throw new BusinessRuleException("empty_audio", "The uploaded audio file is empty.");
        }

        if (lengthBytes > _options.MaxFileBytes)
        {
            throw new BusinessRuleException("audio_too_large",
                $"Audio exceeds the maximum size of {_options.MaxFileBytes / (1024 * 1024)} MB.");
        }

        if (!_options.AllowedContentTypes.Contains(contentType, StringComparer.OrdinalIgnoreCase))
        {
            throw new BusinessRuleException("unsupported_audio",
                $"Unsupported audio type '{contentType}'. Allowed: {string.Join(", ", _options.AllowedContentTypes)}.");
        }

        var duration = await TryReadWavDurationAsync(audio, cancellationToken);
        if (duration.HasValue && duration.Value.TotalSeconds > _options.MaxDurationSeconds)
        {
            throw new BusinessRuleException("audio_too_long",
                $"Audio duration exceeds the configured limit of {_options.MaxDurationSeconds} seconds.");
        }

        var log = new AIProcessingLog(workflow, "transcription",
            Hash($"{fileName}:{lengthBytes}:{contentType}"), (int)Math.Min(lengthBytes, int.MaxValue),
            _provider.ProviderName, _provider.ModelName, "speech-v1", _provider.IsMock);

        var started = DateTime.UtcNow;
        try
        {
            var result = await _provider.TranscribeAsync(
                new SpeechRequest(audio, fileName, contentType, lengthBytes), cancellationToken);

            var latency = (int)(DateTime.UtcNow - started).TotalMilliseconds;
            log.Complete(latency, null, null, null, _currentUser.CorrelationId);
            _db.AIProcessingLogs.Add(log);
            _db.AIUsageLogs.Add(new AIUsageLog(result.Provider, result.Model, "transcription", null, null, null,
                latency, true));
            await _db.SaveChangesAsync(cancellationToken);

            return new TranscriptionResponse(result.Transcript, result.Provider, result.Model, result.IsMock,
                result.Warnings, log.Id);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            var latency = (int)(DateTime.UtcNow - started).TotalMilliseconds;
            var code = ex is AppException app ? app.Code : "transcription_failed";
            log.Fail(code, ex.Message, latency, _currentUser.CorrelationId);
            _db.AIProcessingLogs.Add(log);
            _db.AIUsageLogs.Add(new AIUsageLog(_provider.ProviderName, _provider.ModelName, "transcription", null,
                null, null, latency, false));
            await _db.SaveChangesAsync(CancellationToken.None);
            throw;
        }
    }

    private static async Task<TimeSpan?> TryReadWavDurationAsync(Stream audio, CancellationToken cancellationToken)
    {
        if (!audio.CanSeek || audio.Length < 44)
        {
            return null;
        }

        var original = audio.Position;
        try
        {
            audio.Position = 0;
            var header = new byte[44];
            var read = await audio.ReadAsync(header.AsMemory(0, 44), cancellationToken);
            if (read < 44)
            {
                return null;
            }

            if (header[0] != 'R' || header[1] != 'I' || header[2] != 'F' || header[3] != 'F' ||
                header[8] != 'W' || header[9] != 'A' || header[10] != 'V' || header[11] != 'E')
            {
                return null;
            }

            var byteRate = BitConverter.ToInt32(header, 28);
            var dataSize = BitConverter.ToInt32(header, 40);
            if (byteRate <= 0 || dataSize <= 0)
            {
                return null;
            }

            return TimeSpan.FromSeconds((double)dataSize / byteRate);
        }
        finally
        {
            audio.Position = original;
        }
    }

    private static string Hash(string input) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(input))).ToLowerInvariant();
}
