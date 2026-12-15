using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Platform.Application.Abstractions.AI;
using Platform.Application.Abstractions.Persistence;
using Platform.Application.Configuration;
using Platform.Application.DTOs;

namespace Platform.Application.Services;

public sealed class AIStatusService
{
    private readonly IApplicationDbContext _db;
    private readonly ILLMProvider _llm;
    private readonly ISpeechToTextProvider _speech;
    private readonly IPromptProvider _prompts;
    private readonly DashboardService _dashboard;
    private readonly PlatformInfoOptions _info;

    public AIStatusService(IApplicationDbContext db, ILLMProvider llm, ISpeechToTextProvider speech,
        IPromptProvider prompts, DashboardService dashboard, IOptions<PlatformInfoOptions> info)
    {
        _db = db;
        _llm = llm;
        _speech = speech;
        _prompts = prompts;
        _dashboard = dashboard;
        _info = info.Value;
    }

    public async Task<AIStatusDto> GetAsync(CancellationToken cancellationToken)
    {
        var cutoff = DateTime.UtcNow.AddHours(-24);
        var processing = _db.AIProcessingLogs.AsNoTracking().Where(l => l.CreatedAtUtc >= cutoff);
        var calls = await processing.CountAsync(cancellationToken);
        var failed = await processing.CountAsync(l => !l.Succeeded, cancellationToken);
        var mockCalls = await processing.CountAsync(l => l.IsMock, cancellationToken);

        var usage = _db.AIUsageLogs.AsNoTracking().Where(u => u.CreatedAtUtc >= cutoff);
        var promptTokens = await usage.SumAsync(u => (long?)u.PromptTokens, cancellationToken);
        var completionTokens = await usage.SumAsync(u => (long?)u.CompletionTokens, cancellationToken);
        // SQLite cannot translate SUM over decimal; aggregate after materialising the small result set.
        var costs = await usage.Where(u => u.CostUsd != null).Select(u => u.CostUsd!.Value)
            .ToListAsync(cancellationToken);
        decimal? cost = costs.Count == 0 ? null : costs.Sum();

        var dbPrompts = await _db.PromptVersions.AsNoTracking()
            .OrderBy(p => p.Workflow).ThenBy(p => p.Name)
            .Select(p => new PromptInfoDto(p.Workflow.ToString(), p.Name, p.Version, p.Checksum, p.IsActive))
            .ToListAsync(cancellationToken);

        if (dbPrompts.Count == 0)
        {
            dbPrompts = _prompts.GetAll()
                .Select(p => new PromptInfoDto(p.Workflow.ToString(), p.Name, p.Version, p.Checksum, true))
                .ToList();
        }

        return new AIStatusDto(
            _dashboard.BuildLlmStatus(),
            _dashboard.BuildSpeechStatus(),
            dbPrompts,
            new UsageSummaryDto(calls, failed, mockCalls, promptTokens, completionTokens, cost),
            _info.EnvironmentName,
            DateTime.UtcNow);
    }
}
