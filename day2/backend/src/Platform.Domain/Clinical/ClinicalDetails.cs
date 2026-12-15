using Platform.Domain.Common;
using Platform.Shared.Primitives;

namespace Platform.Domain.Clinical;

public sealed class ClinicalVitals : Entity
{
    private ClinicalVitals()
    {
    }

    public ClinicalVitals(int? systolic, int? diastolic)
    {
        if (systolic is < 40 or > 300)
        {
            throw new BusinessRuleException("invalid_bp", "Systolic blood pressure must be between 40 and 300.");
        }

        if (diastolic is < 20 or > 200)
        {
            throw new BusinessRuleException("invalid_bp", "Diastolic blood pressure must be between 20 and 200.");
        }

        if (systolic.HasValue && diastolic.HasValue && systolic <= diastolic)
        {
            throw new BusinessRuleException("invalid_bp", "Systolic pressure must be greater than diastolic pressure.");
        }

        Systolic = systolic;
        Diastolic = diastolic;
    }

    public int? Systolic { get; private set; }
    public int? Diastolic { get; private set; }
}

public sealed class ClinicalHistory : Entity
{
    private ClinicalHistory()
    {
    }

    public ClinicalHistory(string description)
    {
        Description = Guard.NotBlank(description, nameof(description));
    }

    public string Description { get; private set; } = string.Empty;
}

public sealed class ClinicalMedication : Entity
{
    private ClinicalMedication()
    {
    }

    public ClinicalMedication(string name, string? dose, string? frequency, MedicationAction? action)
    {
        Name = Guard.NotBlank(name, nameof(name));
        Dose = dose?.Trim() ?? string.Empty;
        Frequency = frequency?.Trim() ?? string.Empty;
        Action = action;
    }

    public string Name { get; private set; } = string.Empty;
    public string Dose { get; private set; } = string.Empty;
    public string Frequency { get; private set; } = string.Empty;
    public MedicationAction? Action { get; private set; }
    public Guid ClinicalRecordId { get; private set; }

    public void Update(string name, string? dose, string? frequency, MedicationAction? action)
    {
        Name = Guard.NotBlank(name, nameof(name));
        Dose = dose?.Trim() ?? string.Empty;
        Frequency = frequency?.Trim() ?? string.Empty;
        Action = action;
    }
}

public sealed class ClinicalInvestigation : Entity
{
    private ClinicalInvestigation()
    {
    }

    public ClinicalInvestigation(string name)
    {
        Name = Guard.NotBlank(name, nameof(name));
    }

    public string Name { get; private set; } = string.Empty;
    public Guid ClinicalRecordId { get; private set; }
}

public sealed record ClinicalDraft(
    Guid? PatientId,
    string? ExternalPatientId,
    string? PatientName,
    int? Age,
    Sex Sex,
    string? ChiefComplaint,
    string? Duration,
    ClinicalVitals? Vitals,
    IReadOnlyList<string> History,
    IReadOnlyList<MedicationDraft> Medications,
    IReadOnlyList<string> Investigations,
    string? Diagnosis,
    DateOnly? FollowUpDate);

public sealed record MedicationDraft(string Name, string? Dose, string? Frequency, MedicationAction? Action);
