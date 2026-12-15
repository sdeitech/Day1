using Platform.Domain.Common;
using Platform.Shared.Primitives;

namespace Platform.Application.DTOs;

public sealed record TextExtractionRequest(string Text, string? Source = null);

public sealed record TranscriptionResponse(
    string Transcript,
    string Provider,
    string Model,
    bool IsMock,
    IReadOnlyList<string> Warnings,
    Guid ProcessingLogId);

public sealed class CreateClinicalRecordRequest
{
    public ClinicalExtractionData Data { get; set; } = new();
    public string RawInput { get; set; } = string.Empty;
    public InputSource Source { get; set; } = InputSource.Text;
    public Guid? AIProcessingLogId { get; set; }
    public Guid? WorkflowExecutionId { get; set; }
    public string? ClientRequestId { get; set; }
}

public sealed class UpdateClinicalRecordRequest
{
    public ClinicalExtractionData Data { get; set; } = new();
    public string? RawInput { get; set; }
    public Guid RowVersion { get; set; }
    public string? ChangeReason { get; set; }
}

public sealed record RowVersionRequest(Guid RowVersion);

public sealed record ApproveRequest(Guid RowVersion, string? Notes);

public sealed record RejectRequest(Guid RowVersion, string Reason);

public sealed record ClinicalRecordSummaryDto(
    Guid Id,
    string? PatientName,
    string? PatientId,
    int? Age,
    string? ChiefComplaint,
    RecordStatus Status,
    bool IsAiAssisted,
    bool IsMockAi,
    int MissingFieldCount,
    DateTime CreatedAtUtc,
    DateTime? UpdatedAtUtc);

public sealed record ClinicalRecordDto(
    Guid Id,
    Guid? PatientId,
    string? PatientName,
    string? PatientIdExternal,
    int? Age,
    string? Sex,
    string? ChiefComplaint,
    string? Duration,
    string? Diagnosis,
    DateOnly? FollowUpDate,
    VitalsDto? Vitals,
    IReadOnlyList<string> History,
    IReadOnlyList<MedicationDto> Medications,
    IReadOnlyList<string> Investigations,
    RecordStatus Status,
    string RawInput,
    InputSource Source,
    IReadOnlyList<string> MissingFields,
    IReadOnlyList<string> IncompleteMedicationFields,
    ExtractionEnvelopeMeta? Ai,
    string? ClientRequestId,
    Guid? WorkflowExecutionId,
    DateTime CreatedAtUtc,
    DateTime? UpdatedAtUtc,
    DateTime? SubmittedAtUtc,
    DateTime? ApprovedAtUtc,
    Guid? ApprovedByUserId,
    string? RejectionReason,
    Guid RowVersion);

public sealed record ClinicalListQuery(
    int Page = 1,
    int PageSize = 20,
    RecordStatus? Status = null,
    string? Search = null,
    string SortBy = "createdAt",
    string SortDirection = "desc");

public sealed record ClinicalListResult(PagedResult<ClinicalRecordSummaryDto> Page);

public sealed class CreateLogisticsBookingRequest
{
    public LogisticsExtractionData Data { get; set; } = new();
    public string RawInput { get; set; } = string.Empty;
    public InputSource Source { get; set; } = InputSource.Text;
    public Guid? AIProcessingLogId { get; set; }
    public Guid? WorkflowExecutionId { get; set; }
    public string? ClientRequestId { get; set; }
}

public sealed class UpdateLogisticsBookingRequest
{
    public LogisticsExtractionData Data { get; set; } = new();
    public string? RawInput { get; set; }
    public Guid RowVersion { get; set; }
    public string? ChangeReason { get; set; }
}

public sealed record ConfirmBookingRequest(Guid RowVersion, string? Notes);

public sealed record CancelBookingRequest(Guid RowVersion, string Reason);

public sealed record LogisticsBookingSummaryDto(
    Guid Id,
    string? CustomerName,
    string? Company,
    string? OriginCity,
    string? DestinationCity,
    string? Commodity,
    BookingStatus Status,
    bool IsAiAssisted,
    bool IsMockAi,
    int MissingFieldCount,
    DateTime CreatedAtUtc,
    DateTime? UpdatedAtUtc);

public sealed record LogisticsBookingDto(
    Guid Id,
    Guid? CustomerId,
    string? CustomerName,
    string? Company,
    string? ContactPhone,
    string? ContactEmail,
    string? OriginCity,
    string? OriginPincode,
    string? DestinationCity,
    string? DestinationPincode,
    string? Commodity,
    string? PackageType,
    int? PackageCount,
    decimal? WeightKg,
    DimensionsDto? Dimensions,
    bool? Hazardous,
    DateOnly? PickupDate,
    string? VehicleType,
    bool? InsuranceRequired,
    BookingStatus Status,
    string RawInput,
    InputSource Source,
    IReadOnlyList<string> MissingFields,
    ExtractionEnvelopeMeta? Ai,
    string? ClientRequestId,
    Guid? WorkflowExecutionId,
    DateTime CreatedAtUtc,
    DateTime? UpdatedAtUtc,
    DateTime? SubmittedAtUtc,
    DateTime? ConfirmedAtUtc,
    Guid? ConfirmedByUserId,
    string? CancellationReason,
    Guid RowVersion);

public sealed record LogisticsListQuery(
    int Page = 1,
    int PageSize = 20,
    BookingStatus? Status = null,
    string? Search = null,
    string SortBy = "createdAt",
    string SortDirection = "desc");
