using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Platform.Domain.Common;

namespace Platform.Application.DTOs;

/// <summary>
/// Field-level JSON representation shown to the user. Values are typed JSON nodes so numbers,
/// booleans, arrays and objects keep their original type. Source is the exact supporting text.
/// </summary>
public sealed record StructuredFieldDto(
    JsonNode? Value,
    string Status,
    string? Source,
    double? Confidence);

public sealed class VitalsDto
{
    [JsonPropertyName("bp_systolic")] public int? BpSystolic { get; set; }
    [JsonPropertyName("bp_diastolic")] public int? BpDiastolic { get; set; }
}

public sealed class MedicationDto
{
    [JsonPropertyName("name")] public string? Name { get; set; }
    [JsonPropertyName("dose")] public string? Dose { get; set; }
    [JsonPropertyName("frequency")] public string? Frequency { get; set; }
    [JsonPropertyName("action")] public string? Action { get; set; }
}

public sealed class ClinicalExtractionData
{
    [JsonPropertyName("patient_name")] public string? PatientName { get; set; }
    [JsonPropertyName("patient_id")] public string? PatientId { get; set; }
    [JsonPropertyName("age")] public int? Age { get; set; }
    [JsonPropertyName("sex")] public string? Sex { get; set; }
    [JsonPropertyName("chief_complaint")] public string? ChiefComplaint { get; set; }
    [JsonPropertyName("duration")] public string? Duration { get; set; }
    [JsonPropertyName("vitals")] public VitalsDto? Vitals { get; set; }
    [JsonPropertyName("history")] public List<string> History { get; set; } = new();
    [JsonPropertyName("medications")] public List<MedicationDto> Medications { get; set; } = new();
    [JsonPropertyName("investigations")] public List<string> Investigations { get; set; } = new();
    [JsonPropertyName("diagnosis")] public string? Diagnosis { get; set; }
    [JsonPropertyName("follow_up_date")] public DateOnly? FollowUpDate { get; set; }
}

public sealed class DimensionsDto
{
    [JsonPropertyName("length")] public decimal? Length { get; set; }
    [JsonPropertyName("width")] public decimal? Width { get; set; }
    [JsonPropertyName("height")] public decimal? Height { get; set; }
    [JsonPropertyName("unit")] public string? Unit { get; set; }
}

public sealed class LogisticsExtractionData
{
    [JsonPropertyName("customer_name")] public string? CustomerName { get; set; }
    [JsonPropertyName("company")] public string? Company { get; set; }
    [JsonPropertyName("contact_phone")] public string? ContactPhone { get; set; }
    [JsonPropertyName("contact_email")] public string? ContactEmail { get; set; }
    [JsonPropertyName("origin_city")] public string? OriginCity { get; set; }
    [JsonPropertyName("origin_pincode")] public string? OriginPincode { get; set; }
    [JsonPropertyName("destination_city")] public string? DestinationCity { get; set; }
    [JsonPropertyName("destination_pincode")] public string? DestinationPincode { get; set; }
    [JsonPropertyName("commodity")] public string? Commodity { get; set; }
    [JsonPropertyName("package_type")] public string? PackageType { get; set; }
    [JsonPropertyName("package_count")] public int? PackageCount { get; set; }
    [JsonPropertyName("weight_kg")] public decimal? WeightKg { get; set; }
    [JsonPropertyName("dimensions")] public DimensionsDto? Dimensions { get; set; }
    [JsonPropertyName("hazardous")] public bool? Hazardous { get; set; }
    [JsonPropertyName("pickup_date")] public DateOnly? PickupDate { get; set; }
    [JsonPropertyName("vehicle_type")] public string? VehicleType { get; set; }
    [JsonPropertyName("insurance_required")] public bool? InsuranceRequired { get; set; }
}

public sealed record ExtractionFieldDto(
    string Path,
    string? Value,
    double Confidence,
    string? Evidence,
    ExtractionStatus Status,
    bool IsRequired);

public sealed record ExtractionConflictDto(string Field, string Message);

public sealed record ExtractionEnvelopeMeta(
    string Provider,
    string Model,
    string PromptVersion,
    bool IsMock,
    int DurationMs,
    Guid ProcessingLogId,
    double Confidence,
    int? PromptTokens,
    int? CompletionTokens,
    decimal? CostUsd);

public sealed class ExtractionResponse<T> where T : class
{
    public T Data { get; init; } = default!;
    public string Provider { get; init; } = string.Empty;
    public string Model { get; init; } = string.Empty;
    public string PromptVersion { get; init; } = string.Empty;
    public bool IsMock { get; init; }
    public int DurationMs { get; init; }
    public Guid ProcessingLogId { get; init; }
    public double Confidence { get; init; }
    public int? PromptTokens { get; init; }
    public int? CompletionTokens { get; init; }
    public decimal? CostUsd { get; init; }
    public IReadOnlyList<ExtractionFieldDto> Fields { get; init; } = Array.Empty<ExtractionFieldDto>();
    public IReadOnlyDictionary<string, StructuredFieldDto> StructuredFields { get; init; } =
        new Dictionary<string, StructuredFieldDto>();
    public IReadOnlyList<string> MissingFields { get; init; } = Array.Empty<string>();
    public IReadOnlyList<ExtractionConflictDto> Conflicts { get; init; } = Array.Empty<ExtractionConflictDto>();
    public IReadOnlyList<string> Warnings { get; init; } = Array.Empty<string>();
    public DateTime GeneratedAtUtc { get; init; } = DateTime.UtcNow;
}
