using Platform.Domain.Common;
using Platform.Shared.Primitives;

namespace Platform.Domain.Clinical;

/// <summary>
/// A clinical documentation record. Patient demographics are stored as a snapshot at documentation
/// time (and optionally linked to the patient master index) so historical records never change.
/// </summary>
public sealed class ClinicalRecord : ConcurrencyEntity
{
    private ClinicalRecord()
    {
    }

    public ClinicalRecord(string rawInput, InputSource source, string? clientRequestId)
    {
        RawInput = rawInput ?? string.Empty;
        Source = source;
        ClientRequestId = string.IsNullOrWhiteSpace(clientRequestId) ? null : clientRequestId.Trim();
        Status = RecordStatus.Draft;
    }

    public Guid? PatientId { get; private set; }
    public Patient? Patient { get; private set; }
    public string? PatientName { get; private set; }
    public string? PatientExternalId { get; private set; }
    public int? Age { get; private set; }
    public Sex? Sex { get; private set; }
    public string? ChiefComplaint { get; private set; }
    public string? Duration { get; private set; }
    public string? Diagnosis { get; private set; }
    public DateOnly? FollowUpDate { get; private set; }
    public ClinicalVitals? Vitals { get; private set; }
    public string RawInput { get; private set; } = string.Empty;
    public InputSource Source { get; private set; }
    public RecordStatus Status { get; private set; }
    public Guid? AIProcessingLogId { get; private set; }
    public AI.AIProcessingLog? AIProcessingLog { get; private set; }
    public Guid? WorkflowExecutionId { get; private set; }
    public string? ClientRequestId { get; private set; }
    public DateTime? SubmittedAtUtc { get; private set; }
    public DateTime? ApprovedAtUtc { get; private set; }
    public Guid? ApprovedByUserId { get; private set; }
    public string? RejectionReason { get; private set; }

    public ICollection<ClinicalHistory> History { get; private set; } = new List<ClinicalHistory>();
    public ICollection<ClinicalMedication> Medications { get; private set; } = new List<ClinicalMedication>();
    public ICollection<ClinicalInvestigation> Investigations { get; private set; } = new List<ClinicalInvestigation>();
    public ICollection<ClinicalRecordVersion> Versions { get; private set; } = new List<ClinicalRecordVersion>();
    public ICollection<ClinicalReviewLog> ReviewLogs { get; private set; } = new List<ClinicalReviewLog>();

    public IReadOnlyList<string> MissingRequiredFields()
    {
        var missing = new List<string>();
        if (string.IsNullOrWhiteSpace(PatientName)) missing.Add("patient_name");
        if (string.IsNullOrWhiteSpace(PatientExternalId)) missing.Add("patient_id");
        if (!Age.HasValue) missing.Add("age");
        if (!Sex.HasValue || Sex == Common.Sex.Unknown) missing.Add("sex");
        if (string.IsNullOrWhiteSpace(ChiefComplaint)) missing.Add("chief_complaint");
        if (string.IsNullOrWhiteSpace(Duration)) missing.Add("duration");
        return missing;
    }

    public IReadOnlyList<string> IncompleteMedicationFields()
    {
        return Medications
            .SelectMany(m => new[]
            {
                string.IsNullOrWhiteSpace(m.Name) ? "medications.name" : null,
                string.IsNullOrWhiteSpace(m.Dose) ? "medications.dose" : null,
                string.IsNullOrWhiteSpace(m.Frequency) ? "medications.frequency" : null,
                !m.Action.HasValue ? "medications.action" : null
            })
            .Where(x => x is not null)
            .Select(x => x!)
            .Distinct()
            .ToList();
    }

    public void ApplyDraft(ClinicalDraft draft)
    {
        PatientId = draft.PatientId;
        PatientName = Clean(draft.PatientName);
        PatientExternalId = Clean(draft.ExternalPatientId);
        Age = draft.Age;
        Sex = draft.Sex == Common.Sex.Unknown ? null : draft.Sex;
        ChiefComplaint = Clean(draft.ChiefComplaint);
        Duration = Clean(draft.Duration);
        Diagnosis = Clean(draft.Diagnosis);
        FollowUpDate = draft.FollowUpDate;
        Vitals = draft.Vitals;

        History.Clear();
        foreach (var item in draft.History.Where(x => !string.IsNullOrWhiteSpace(x)))
        {
            History.Add(new ClinicalHistory(item.Trim()));
        }

        Medications.Clear();
        foreach (var med in draft.Medications.Where(x => !string.IsNullOrWhiteSpace(x.Name)))
        {
            Medications.Add(new ClinicalMedication(med.Name, med.Dose, med.Frequency, med.Action));
        }

        Investigations.Clear();
        foreach (var item in draft.Investigations.Where(x => !string.IsNullOrWhiteSpace(x)))
        {
            Investigations.Add(new ClinicalInvestigation(item.Trim()));
        }

        Touch("system");
    }

    public void LinkPatient(Guid patientId) => PatientId = patientId;

    public void Submit(string actor)
    {
        var missing = MissingRequiredFields();
        if (missing.Count > 0)
        {
            throw new BusinessRuleException("missing_required_fields",
                "Complete all mandatory clinical fields before submitting for review.",
                missing.ToDictionary(x => x, _ => new[] { "This field is mandatory." }));
        }

        if (IncompleteMedicationFields().Count > 0)
        {
            throw new BusinessRuleException("incomplete_medication",
                "Every medication needs a name, dose and frequency before submission.");
        }

        Status = RecordStatus.PendingReview;
        SubmittedAtUtc = DateTime.UtcNow;
        RejectionReason = null;
        Touch(actor);
    }

    public void Approve(string actor, Guid approverId)
    {
        if (Status != RecordStatus.PendingReview)
        {
            throw new BusinessRuleException("invalid_transition",
                "Only a record pending clinical review can be approved.");
        }

        var missing = MissingRequiredFields();
        if (missing.Count > 0)
        {
            throw new BusinessRuleException("missing_required_fields",
                "The record still has missing mandatory fields.",
                missing.ToDictionary(x => x, _ => new[] { "This field is mandatory." }));
        }

        Status = RecordStatus.Approved;
        ApprovedAtUtc = DateTime.UtcNow;
        ApprovedByUserId = approverId;
        Touch(actor);
    }

    public void Reject(string actor, string reason)
    {
        if (Status != RecordStatus.PendingReview)
        {
            throw new BusinessRuleException("invalid_transition", "Only a record pending review can be rejected.");
        }

        if (string.IsNullOrWhiteSpace(reason))
        {
            throw new BusinessRuleException("reason_required", "A rejection reason is required.");
        }

        Status = RecordStatus.Rejected;
        RejectionReason = reason.Trim();
        Touch(actor);
    }

    public void ReopenForReview(string actor)
    {
        if (Status == RecordStatus.Draft)
        {
            return;
        }

        Status = RecordStatus.Draft;
        ApprovedAtUtc = null;
        ApprovedByUserId = null;
        RejectionReason = null;
        Touch(actor);
    }

    public void SetRawInput(string rawInput) => RawInput = rawInput ?? string.Empty;

    public void SetAIProcessingLog(Guid id) => AIProcessingLogId = id;

    public void LinkWorkflowExecution(Guid id) => WorkflowExecutionId = id;

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
