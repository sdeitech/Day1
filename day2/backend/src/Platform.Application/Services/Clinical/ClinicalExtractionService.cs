using Microsoft.Extensions.Options;
using Platform.Application.Abstractions.AI;
using Platform.Application.Abstractions.Persistence;
using Platform.Application.Abstractions.Security;
using Platform.Application.Configuration;
using Platform.Application.DTOs;
using Platform.Application.Services.Extraction;
using Platform.Domain.Common;

namespace Platform.Application.Services.Clinical;

public sealed class ClinicalExtractionService : BaseExtractionService<ClinicalExtractionData>, IClinicalExtractionService
{
    private static readonly string[] Required =
    {
        "patient_name", "patient_id", "age", "sex", "chief_complaint", "duration"
    };

    public ClinicalExtractionService(ILLMProvider llm, IPromptProvider prompts, IStructuredOutputValidator validator,
        IInputSanitizer sanitizer, IApplicationDbContext db, ICurrentUser currentUser, IOptions<AIOptions> options)
        : base(llm, prompts, validator, sanitizer, db, currentUser, options)
    {
    }

    protected override WorkflowType Workflow => WorkflowType.Clinical;
    protected override IReadOnlyList<string> RequiredPaths => Required;

    protected override IReadOnlyList<string> AdditionalMissingFields(ClinicalExtractionData data)
    {
        var missing = new List<string>();
        for (var i = 0; i < data.Medications.Count; i++)
        {
            var med = data.Medications[i];
            if (string.IsNullOrWhiteSpace(med.Name))
            {
                continue;
            }

            if (string.IsNullOrWhiteSpace(med.Dose)) missing.Add($"medications[{i}].dose");
            if (string.IsNullOrWhiteSpace(med.Frequency)) missing.Add($"medications[{i}].frequency");
            if (string.IsNullOrWhiteSpace(med.Action)) missing.Add($"medications[{i}].action");
        }

        return missing;
    }

    protected override IReadOnlyList<ExtractionConflictDto> DetectConflicts(ClinicalExtractionData data, Envelope envelope)
    {
        var conflicts = envelope.Conflicts
            .Where(c => !string.IsNullOrWhiteSpace(c.Field))
            .Select(c => new ExtractionConflictDto(c.Field, string.IsNullOrWhiteSpace(c.Message)
                ? "The provider flagged this value as conflicting."
                : c.Message))
            .ToList();

        if (data.Age is < 0 or > 150)
        {
            conflicts.Add(new ExtractionConflictDto("age", "Age must be between 0 and 150."));
        }

        if (data.Vitals is { BpSystolic: not null, BpDiastolic: not null } v)
        {
            if (v.BpSystolic is < 40 or > 300)
            {
                conflicts.Add(new ExtractionConflictDto("vitals.bp_systolic",
                    "Systolic pressure must be between 40 and 300."));
            }

            if (v.BpDiastolic is < 20 or > 200)
            {
                conflicts.Add(new ExtractionConflictDto("vitals.bp_diastolic",
                    "Diastolic pressure must be between 20 and 200."));
            }

            if (v.BpSystolic <= v.BpDiastolic)
            {
                conflicts.Add(new ExtractionConflictDto("vitals.bp_systolic",
                    "Systolic pressure must be greater than diastolic pressure."));
            }
        }

        var grouped = data.Medications
            .Where(m => !string.IsNullOrWhiteSpace(m.Name))
            .GroupBy(m => m.Name!.Trim().ToLowerInvariant())
            .Where(g => g.Count() > 1);

        foreach (var group in grouped)
        {
            var actions = group.Select(m => m.Action).Distinct().Count();
            var doses = group.Select(m => m.Dose).Distinct().Count();
            if (actions > 1 || doses > 1)
            {
                conflicts.Add(new ExtractionConflictDto("medications",
                    $"Conflicting instructions were found for '{group.First().Name}'. Confirm the intended action and dose."));
            }
        }

        if (data.FollowUpDate.HasValue && data.FollowUpDate.Value < DateOnly.FromDateTime(DateTime.UtcNow))
        {
            conflicts.Add(new ExtractionConflictDto("follow_up_date",
                "The follow-up date is in the past. Confirm whether this is correct."));
        }

        return conflicts;
    }

    protected override ClinicalExtractionData Normalize(ClinicalExtractionData data, List<string> warnings)
    {
        data.PatientName = Clean(data.PatientName);
        data.PatientId = Clean(data.PatientId);
        data.ChiefComplaint = Clean(data.ChiefComplaint);
        data.Duration = Clean(data.Duration);
        data.Diagnosis = Clean(data.Diagnosis);

        data.Sex = NormalizeSex(data.Sex, warnings);

        data.History = NormalizeList(data.History);
        data.Investigations = NormalizeList(data.Investigations);

        foreach (var med in data.Medications)
        {
            med.Name = Clean(med.Name);
            med.Dose = Clean(med.Dose);
            med.Frequency = Clean(med.Frequency);
            med.Action = NormalizeAction(med.Action, warnings);
        }

        if (data.Vitals is not null)
        {
            if (data.Vitals.BpSystolic is null && data.Vitals.BpDiastolic is null)
            {
                data.Vitals = null;
            }
        }

        return data;
    }

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static List<string> NormalizeList(IEnumerable<string>? values) =>
        (values ?? Enumerable.Empty<string>())
            .Where(v => !string.IsNullOrWhiteSpace(v))
            .Select(v => v.Trim())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

    private static string? NormalizeSex(string? sex, List<string> warnings)
    {
        if (string.IsNullOrWhiteSpace(sex))
        {
            return null;
        }

        var value = sex.Trim().ToLowerInvariant();
        return value switch
        {
            "male" or "m" or "man" => "Male",
            "female" or "f" or "woman" => "Female",
            "other" or "non-binary" or "nonbinary" => "Other",
            "unknown" => null,
            _ => AddWarning(warnings, sex)
        };
    }

    private static string? AddWarning(List<string> warnings, string sex)
    {
        warnings.Add($"Unrecognised sex value '{sex}' was cleared. Select a valid value before approval.");
        return null;
    }

    private static string? NormalizeAction(string? action, List<string> warnings)
    {
        if (string.IsNullOrWhiteSpace(action))
        {
            return null;
        }

        var value = action.Trim().ToLowerInvariant();
        return value switch
        {
            "start" or "starting" or "initiate" or "begin" => "start",
            "continue" or "continuing" or "ongoing" => "continue",
            "stop" or "stopping" or "discontinue" or "cease" => "stop",
            _ => InvalidAction(warnings, action)
        };
    }

    private static string? InvalidAction(List<string> warnings, string action)
    {
        warnings.Add($"Unrecognised medication action '{action}' was cleared. Choose start, continue or stop.");
        return null;
    }
}
