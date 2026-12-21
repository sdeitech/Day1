using System.ComponentModel;
using System.Text.Json.Serialization;

namespace ExtractionDemo;

// ─────────────────────────────────────────────────────────────
//  Every extracted data point carries: value + status + source span
//  status: "extracted" (said directly) | "inferred" (derived) | "missing"
// ─────────────────────────────────────────────────────────────
public abstract class Traced
{
    [Description("One of: extracted (explicitly said), inferred (derived/converted from what was said), missing (not mentioned).")]
    public string Status { get; set; } = "missing";

    [Description("Exact words copied verbatim from the transcript that this value comes from. null when status is missing.")]
    public string? SourceText { get; set; }

    [Description("Always null. Computed by the system.")]
    public int? Start { get; set; }

    [Description("Always null. Computed by the system.")]
    public int? End { get; set; }

    [JsonIgnore] public abstract object? RawValue { get; }
}

public sealed class StrField : Traced
{
    public string? Value { get; set; }
    [JsonIgnore] public override object? RawValue => Value;
}

public sealed class IntField : Traced
{
    public int? Value { get; set; }
    [JsonIgnore] public override object? RawValue => Value;
}

public sealed class NumField : Traced
{
    public double? Value { get; set; }
    [JsonIgnore] public override object? RawValue => Value;
}

public sealed class BoolField : Traced
{
    public bool? Value { get; set; }
    [JsonIgnore] public override object? RawValue => Value;
}

public sealed class DateField : Traced
{
    [Description("Date in yyyy-MM-dd format. Relative dates (e.g. 'next week') must be converted using the reference date and marked inferred.")]
    public string? Value { get; set; }
    [JsonIgnore] public override object? RawValue => Value;
}

// ───────────────────────── Task 1: Clinical note ─────────────────────────

public sealed class MedicationItem : Traced
{
    [Description("Drug name, e.g. Aspirin")] public string? Name { get; set; }
    [Description("Dose with unit, e.g. 75 mg")] public string? Dosage { get; set; }
    [Description("How often, e.g. once daily")] public string? Frequency { get; set; }
    [JsonIgnore] public override object? RawValue => Name;
}

public sealed class Vitals
{
    [Description("Systolic blood pressure in mmHg")] public IntField BpSystolic { get; set; } = new();
    [Description("Diastolic blood pressure in mmHg")] public IntField BpDiastolic { get; set; } = new();
}

[Description("Structured clinical note extracted from a doctor-patient OPD consultation.")]
public sealed class ClinicalNote
{
    public StrField PatientName { get; set; } = new();
    public StrField PatientId { get; set; } = new();
    [Description("Age in years")] public IntField Age { get; set; } = new();
    [Description("male | female | other")] public StrField Gender { get; set; } = new();
    public StrField ChiefComplaint { get; set; } = new();
    [Description("How long the complaint has lasted, e.g. 3 days")] public StrField Duration { get; set; } = new();
    public Vitals Vitals { get; set; } = new();
    [Description("Past medical history of the patient")] public StrField History { get; set; } = new();
    public StrField FamilyHistory { get; set; } = new();
    [Description("One item per prescribed medicine. Empty list if none.")] public List<MedicationItem> Medications { get; set; } = new();
    [Description("One item per test/investigation ordered. Empty list if none.")] public List<StrField> Investigations { get; set; } = new();
    public StrField Diagnosis { get; set; } = new();
    public DateField FollowUpDate { get; set; } = new();
}

// ───────────────────────── Task 2: Logistics quote ─────────────────────────

[Description("Freight quotation request extracted from a customer email.")]
public sealed class QuoteRequest
{
    public StrField CustomerName { get; set; } = new();
    public StrField Company { get; set; } = new();
    public StrField ContactPhone { get; set; } = new();
    public StrField ContactEmail { get; set; } = new();
    public StrField OriginCity { get; set; } = new();
    [Description("6-digit Indian PIN code")] public StrField OriginPinCode { get; set; } = new();
    public StrField DestinationCity { get; set; } = new();
    [Description("6-digit Indian PIN code")] public StrField DestinationPinCode { get; set; } = new();
    public StrField Commodity { get; set; } = new();
    [Description("e.g. pallet, carton, drum, crate")] public StrField PackageType { get; set; } = new();
    public IntField PackageCount { get; set; } = new();
    [Description("Total weight in kilograms. Convert tons -> kg (1 ton = 1000 kg) and mark inferred.")] public NumField WeightKg { get; set; } = new();
    [Description("Package dimensions L x W x H with unit")] public StrField Dimensions { get; set; } = new();
    public BoolField IsHazardous { get; set; } = new();
    public DateField PickupDate { get; set; } = new();
    [Description("e.g. 20ft truck, 32ft MXL, trailer")] public StrField VehicleType { get; set; } = new();
    public BoolField InsuranceRequired { get; set; } = new();
}
