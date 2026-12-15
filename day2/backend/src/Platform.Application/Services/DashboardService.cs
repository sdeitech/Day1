using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Platform.Application.Abstractions.AI;
using Platform.Application.Abstractions.Persistence;
using Platform.Application.Configuration;
using Platform.Application.DTOs;
using Platform.Domain.Common;
using Platform.Domain.Logistics;

namespace Platform.Application.Services;

public sealed class DashboardService
{
    private readonly IApplicationDbContext _db;
    private readonly ILLMProvider _llm;
    private readonly ISpeechToTextProvider _speech;
    private readonly AIOptions _aiOptions;

    public DashboardService(IApplicationDbContext db, ILLMProvider llm, ISpeechToTextProvider speech,
        IOptions<AIOptions> aiOptions)
    {
        _db = db;
        _llm = llm;
        _speech = speech;
        _aiOptions = aiOptions.Value;
    }

    public async Task<DashboardSummaryDto> GetSummaryAsync(CancellationToken cancellationToken)
    {
        var clinical = _db.ClinicalRecords.AsNoTracking();
        var logistics = _db.LogisticsBookings.AsNoTracking();

        var clinicalCount = await clinical.CountAsync(cancellationToken);
        var logisticsCount = await logistics.CountAsync(cancellationToken);
        var clinicalPending = await clinical.CountAsync(r => r.Status == RecordStatus.PendingReview, cancellationToken);
        var logisticsPending = await logistics.CountAsync(b => b.Status == BookingStatus.PendingReview,
            cancellationToken);
        var clinicalApproved = await clinical.CountAsync(r => r.Status == RecordStatus.Approved, cancellationToken);
        var logisticsConfirmed = await logistics.CountAsync(b => b.Status == BookingStatus.Confirmed,
            cancellationToken);
        var clinicalDrafts = await clinical.CountAsync(r => r.Status == RecordStatus.Draft, cancellationToken);
        var logisticsDrafts = await logistics.CountAsync(b => b.Status == BookingStatus.Draft, cancellationToken);

        var recentClinical = await clinical
            .OrderByDescending(r => r.CreatedAtUtc)
            .Take(8)
            .Select(r => new RecentActivityDto(r.Id, "Clinical", r.PatientName ?? "Unnamed patient",
                r.Status.ToString(), r.CreatedAtUtc))
            .ToListAsync(cancellationToken);

        var recentLogistics = await logistics
            .OrderByDescending(b => b.CreatedAtUtc)
            .Take(8)
            .Select(b => new RecentActivityDto(b.Id, "Logistics", b.CustomerName ?? "Unnamed customer",
                b.Status.ToString(), b.CreatedAtUtc))
            .ToListAsync(cancellationToken);

        var recent = recentClinical.Concat(recentLogistics)
            .OrderByDescending(r => r.CreatedAtUtc)
            .Take(8)
            .ToList();

        return new DashboardSummaryDto(
            clinicalCount,
            logisticsCount,
            clinicalPending + logisticsPending,
            clinicalApproved + logisticsConfirmed,
            clinicalDrafts,
            logisticsDrafts,
            recent,
            BuildLlmStatus(),
            BuildSpeechStatus(),
            DateTime.UtcNow);
    }

    public ProviderStatusDto BuildLlmStatus()
    {
        if (_llm.IsMock)
        {
            return new ProviderStatusDto("llm", _llm.ProviderName, _llm.ModelName, true, true,
                "Mock provider active. Extractions are deterministic test rules, not real AI.");
        }

        return _llm.IsConfigured
            ? new ProviderStatusDto("llm", _llm.ProviderName, _llm.ModelName, true, false,
                "Live provider configured.")
            : new ProviderStatusDto("llm", _llm.ProviderName, _llm.ModelName, false, false,
                "Provider selected but credentials are missing. Set AI_API_KEY (or AI__APIKEY).");
    }

    public ProviderStatusDto BuildSpeechStatus()
    {
        if (_speech.IsMock)
        {
            var configured = _aiOptions.MockSpeechTranscript.Length > 0;
            return new ProviderStatusDto("speech", _speech.ProviderName, _speech.ModelName, configured, true,
                configured
                    ? "Mock transcription enabled. The configured sample transcript is labelled and must not be treated as real speech recognition."
                    : "Speech provider is not configured. Recordings can be uploaded but cannot be transcribed; type the text instead.");
        }

        return _speech.IsConfigured
            ? new ProviderStatusDto("speech", _speech.ProviderName, _speech.ModelName, true, false,
                "Live speech-to-text provider configured.")
            : new ProviderStatusDto("speech", _speech.ProviderName, _speech.ModelName, false, false,
                "Speech provider selected but credentials are missing. Set SPEECH_API_KEY.");
    }
}
