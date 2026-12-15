using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Platform.Application.Abstractions.Persistence;
using Platform.Application.Abstractions.Security;
using Platform.Application.DTOs;
using Platform.Application.Mapping;
using Platform.Domain.Agents;
using Platform.Domain.Common;
using Platform.Domain.Clinical;
using Platform.Shared.Primitives;

namespace Platform.Application.Services.Clinical;

public sealed class ClinicalRecordService
{
    private readonly IApplicationDbContext _db;
    private readonly ICurrentUser _currentUser;
    private readonly AuditTrail _audit;

    public ClinicalRecordService(IApplicationDbContext db, ICurrentUser currentUser, AuditTrail audit)
    {
        _db = db;
        _currentUser = currentUser;
        _audit = audit;
    }

    public async Task<ClinicalRecordDto> CreateAsync(CreateClinicalRecordRequest request,
        CancellationToken cancellationToken)
    {
        GuardData(request.Data);

        if (!string.IsNullOrWhiteSpace(request.ClientRequestId))
        {
            var actorKey = _currentUser.UserId?.ToString();
            var existing = await QueryWithDetails()
                .FirstOrDefaultAsync(r => r.ClientRequestId == request.ClientRequestId && r.CreatedBy == actorKey,
                    cancellationToken);
            if (existing is not null)
            {
                return ClinicalMapping.ToDto(existing);
            }
        }

        await EnsureProcessingLogAsync(request.AIProcessingLogId, cancellationToken);
        var execution = await GetExecutionAsync(request.WorkflowExecutionId, cancellationToken);

        var record = new ClinicalRecord(request.RawInput, request.Source, request.ClientRequestId)
        {
            CreatedBy = ActorKey
        };
        record.ApplyDraft(ClinicalMapping.ToDraft(request.Data));

        if (request.AIProcessingLogId.HasValue)
        {
            record.SetAIProcessingLog(request.AIProcessingLogId.Value);
        }

        if (execution is not null)
        {
            record.LinkWorkflowExecution(execution.Id);
            execution.SetStatus(WorkflowStatus.Persisted);
        }

        AddVersion(record, "Initial draft");
        record.ReviewLogs.Add(new ClinicalReviewLog(record.Id, ReviewAction.Updated, "Draft created",
            _currentUser.UserId));

        _db.ClinicalRecords.Add(record);
        _audit.Add("clinical_record.created", "ClinicalRecord", record.Id.ToString());

        await SaveAsync(cancellationToken);
        return await GetAsync(record.Id, cancellationToken);
    }

    public async Task<ClinicalRecordDto> UpdateAsync(Guid id, UpdateClinicalRecordRequest request,
        CancellationToken cancellationToken)
    {
        GuardData(request.Data);
        var record = await GetTrackedAsync(id, cancellationToken);
        EnsureRowVersion(record.RowVersion, request.RowVersion);

        await EnsureProcessingLogAsync(record.AIProcessingLogId, cancellationToken);

        record.ReopenForReview(Actor);
        record.ApplyDraft(ClinicalMapping.ToDraft(request.Data));

        if (!string.IsNullOrWhiteSpace(request.RawInput))
        {
            record.SetRawInput(request.RawInput);
        }

        AddVersion(record, request.ChangeReason ?? "Clinician correction");
        record.ReviewLogs.Add(new ClinicalReviewLog(record.Id, ReviewAction.Updated,
            request.ChangeReason ?? "Clinician correction", _currentUser.UserId));
        _audit.Add("clinical_record.updated", "ClinicalRecord", record.Id.ToString());

        await SaveAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public async Task<ClinicalRecordDto> SubmitAsync(Guid id, RowVersionRequest request,
        CancellationToken cancellationToken)
    {
        var record = await GetTrackedAsync(id, cancellationToken);
        EnsureRowVersion(record.RowVersion, request.RowVersion);

        await EnsurePatientAsync(record, cancellationToken);
        record.Submit(Actor);
        record.ReviewLogs.Add(new ClinicalReviewLog(record.Id, ReviewAction.Submitted,
            "Submitted for clinician approval", _currentUser.UserId));
        _audit.Add("clinical_record.submitted", "ClinicalRecord", record.Id.ToString());

        await SaveAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public async Task<ClinicalRecordDto> ApproveAsync(Guid id, ApproveRequest request,
        CancellationToken cancellationToken)
    {
        var userId = _currentUser.UserId ??
                     throw new ForbiddenException("An authenticated clinician is required to approve records.");
        var record = await GetTrackedAsync(id, cancellationToken);
        EnsureRowVersion(record.RowVersion, request.RowVersion);

        await EnsurePatientAsync(record, cancellationToken);
        record.Approve(Actor, userId);
        record.ReviewLogs.Add(new ClinicalReviewLog(record.Id, ReviewAction.Approved, request.Notes,
            _currentUser.UserId));
        _audit.Add("clinical_record.approved", "ClinicalRecord", record.Id.ToString(),
            "Human clinician approval recorded.");

        if (record.WorkflowExecutionId.HasValue)
        {
            var execution = await _db.WorkflowExecutions.FirstOrDefaultAsync(
                e => e.Id == record.WorkflowExecutionId.Value, cancellationToken);
            execution?.SetStatus(WorkflowStatus.Completed);
        }

        await SaveAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public async Task<ClinicalRecordDto> RejectAsync(Guid id, RejectRequest request,
        CancellationToken cancellationToken)
    {
        var record = await GetTrackedAsync(id, cancellationToken);
        EnsureRowVersion(record.RowVersion, request.RowVersion);

        record.Reject(Actor, request.Reason);
        record.ReviewLogs.Add(new ClinicalReviewLog(record.Id, ReviewAction.Rejected, request.Reason,
            _currentUser.UserId));
        _audit.Add("clinical_record.rejected", "ClinicalRecord", record.Id.ToString());

        await SaveAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    public async Task<ClinicalRecordDto> GetAsync(Guid id, CancellationToken cancellationToken)
    {
        var record = await QueryWithDetails().AsNoTracking().FirstOrDefaultAsync(r => r.Id == id, cancellationToken)
                     ?? throw new NotFoundException("ClinicalRecord", id);
        return ClinicalMapping.ToDto(record);
    }

    public async Task<PagedResult<ClinicalRecordSummaryDto>> ListAsync(ClinicalListQuery query,
        CancellationToken cancellationToken)
    {
        var page = Math.Max(1, query.Page);
        var pageSize = Math.Clamp(query.PageSize, 1, 100);

        var q = _db.ClinicalRecords.AsNoTracking().AsQueryable();
        if (query.Status.HasValue)
        {
            q = q.Where(r => r.Status == query.Status.Value);
        }

        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            var term = query.Search.Trim().ToLowerInvariant();
            q = q.Where(r => (r.PatientName != null && r.PatientName.ToLower().Contains(term))
                             || (r.PatientExternalId != null && r.PatientExternalId.ToLower().Contains(term))
                             || (r.ChiefComplaint != null && r.ChiefComplaint.ToLower().Contains(term)));
        }

        var total = await q.CountAsync(cancellationToken);
        q = (query.SortBy?.ToLowerInvariant(), query.SortDirection?.ToLowerInvariant()) switch
        {
            ("patientname", "asc") => q.OrderBy(r => r.PatientName),
            ("patientname", _) => q.OrderByDescending(r => r.PatientName),
            ("status", "asc") => q.OrderBy(r => r.Status),
            ("status", _) => q.OrderByDescending(r => r.Status),
            ("updatedat", "asc") => q.OrderBy(r => r.UpdatedAtUtc ?? r.CreatedAtUtc),
            ("createdat", "asc") => q.OrderBy(r => r.CreatedAtUtc),
            _ => q.OrderByDescending(r => r.CreatedAtUtc)
        };

        var rows = await q.Skip((page - 1) * pageSize).Take(pageSize)
            .Select(r => new
            {
                r.Id,
                r.PatientName,
                r.PatientExternalId,
                r.Age,
                r.ChiefComplaint,
                r.Status,
                IsAi = r.AIProcessingLogId != null,
                IsMock = r.AIProcessingLog != null && r.AIProcessingLog.IsMock,
                r.CreatedAtUtc,
                r.UpdatedAtUtc,
                Missing = (r.PatientName == null ? 1 : 0) + (r.PatientExternalId == null ? 1 : 0) +
                          (r.Age == null ? 1 : 0) + (r.Sex == null ? 1 : 0) +
                          (r.ChiefComplaint == null ? 1 : 0) + (r.Duration == null ? 1 : 0)
            })
            .ToListAsync(cancellationToken);

        var items = rows.Select(r => new ClinicalRecordSummaryDto(r.Id, r.PatientName, r.PatientExternalId,
            r.Age, r.ChiefComplaint, r.Status, r.IsAi, r.IsMock, r.Missing, r.CreatedAtUtc, r.UpdatedAtUtc)).ToList();

        return new PagedResult<ClinicalRecordSummaryDto>(items, page, pageSize, total);
    }

    private IQueryable<ClinicalRecord> QueryWithDetails() =>
        _db.ClinicalRecords
            .Include(r => r.Vitals)
            .Include(r => r.History)
            .Include(r => r.Medications)
            .Include(r => r.Investigations)
            .Include(r => r.Versions)
            .Include(r => r.AIProcessingLog)
            .ThenInclude(l => l!.FieldResults);

    private async Task<ClinicalRecord> GetTrackedAsync(Guid id, CancellationToken cancellationToken) =>
        await QueryWithDetails().FirstOrDefaultAsync(r => r.Id == id, cancellationToken)
        ?? throw new NotFoundException("ClinicalRecord", id);

    private async Task EnsurePatientAsync(ClinicalRecord record, CancellationToken cancellationToken)
    {
        if (record.PatientId.HasValue)
        {
            return;
        }

        if (string.IsNullOrWhiteSpace(record.PatientExternalId) || string.IsNullOrWhiteSpace(record.PatientName) ||
            !record.Age.HasValue || !record.Sex.HasValue)
        {
            throw new BusinessRuleException("missing_required_fields",
                "Patient name, patient ID, age and sex are required before submission.");
        }

        var patient = await _db.Patients.FirstOrDefaultAsync(
            p => p.ExternalPatientId == record.PatientExternalId, cancellationToken);

        if (patient is null)
        {
            patient = new Patient(record.PatientExternalId, record.PatientName, record.Age.Value, record.Sex.Value);
            _db.Patients.Add(patient);
        }

        record.LinkPatient(patient.Id);
    }

    private async Task EnsureProcessingLogAsync(Guid? logId, CancellationToken cancellationToken)
    {
        if (!logId.HasValue)
        {
            return;
        }

        var log = await _db.AIProcessingLogs.AsNoTracking()
            .FirstOrDefaultAsync(l => l.Id == logId.Value && l.Workflow == WorkflowType.Clinical,
                cancellationToken);

        if (log is null)
        {
            throw new BusinessRuleException("invalid_ai_log", "The referenced AI extraction job was not found.");
        }
    }

    private async Task<WorkflowExecution?> GetExecutionAsync(Guid? executionId, CancellationToken cancellationToken)
    {
        if (!executionId.HasValue)
        {
            return null;
        }

        var execution = await _db.WorkflowExecutions
            .FirstOrDefaultAsync(e => e.Id == executionId.Value, cancellationToken)
            ?? throw new BusinessRuleException("invalid_agent_execution",
                "The referenced agent execution was not found.");

        if (execution.Workflow != WorkflowType.Clinical)
        {
            throw new BusinessRuleException("workflow_mismatch",
                "The agent execution belongs to a different workflow.");
        }

        return execution;
    }

    private void AddVersion(ClinicalRecord record, string? reason)
    {
        var snapshot = JsonSerializer.Serialize(new
        {
            data = ClinicalMapping.ToData(record),
            status = record.Status.ToString(),
            capturedAtUtc = DateTime.UtcNow
        });

        record.Versions.Add(new ClinicalRecordVersion(record.Id, record.Versions.Count + 1, snapshot, reason,
            Actor));
    }

    private void EnsureRowVersion(Guid actual, Guid supplied)
    {
        if (actual != supplied)
        {
            throw new ConflictException(
                "This record was modified by another user. Reload it and re-apply your changes.");
        }
    }

    private static void GuardData(ClinicalExtractionData data)
    {
        if (data.Age is < 0 or > 150)
        {
            throw new BusinessRuleException("invalid_age", "Age must be between 0 and 150.");
        }

        foreach (var med in data.Medications)
        {
            if (!string.IsNullOrWhiteSpace(med.Action) &&
                !new[] { "start", "continue", "stop" }.Contains(med.Action.Trim().ToLowerInvariant()))
            {
                throw new BusinessRuleException("invalid_medication_action",
                    "Medication action must be start, continue or stop.");
            }
        }
    }

    private async Task SaveAsync(CancellationToken cancellationToken)
    {
        try
        {
            await _db.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateConcurrencyException)
        {
            throw new ConflictException("The record was modified concurrently. Reload and try again.");
        }
    }

    private string Actor => _currentUser.DisplayName ?? _currentUser.Email ?? "system";
    private string? ActorKey => _currentUser.UserId?.ToString();
}
