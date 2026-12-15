using Platform.Application.DTOs;
using Platform.Domain.Common;
using Platform.Domain.Clinical;
using Platform.Domain.Logistics;

namespace Platform.Application.Mapping;

public static class ClinicalMapping
{
    public static ClinicalDraft ToDraft(ClinicalExtractionData data, Guid? patientId = null)
    {
        ClinicalVitals? vitals = null;
        if (data.Vitals is not null && (data.Vitals.BpSystolic.HasValue || data.Vitals.BpDiastolic.HasValue))
        {
            vitals = new ClinicalVitals(data.Vitals.BpSystolic, data.Vitals.BpDiastolic);
        }

        return new ClinicalDraft(
            patientId,
            data.PatientId,
            data.PatientName,
            data.Age,
            ParseSex(data.Sex),
            data.ChiefComplaint,
            data.Duration,
            vitals,
            data.History,
            data.Medications
                .Where(m => !string.IsNullOrWhiteSpace(m.Name))
                .Select(m => new MedicationDraft(m.Name!, m.Dose, m.Frequency, ParseAction(m.Action)))
                .ToList(),
            data.Investigations,
            data.Diagnosis,
            data.FollowUpDate);
    }

    public static ClinicalExtractionData ToData(ClinicalRecord record)
    {
        return new ClinicalExtractionData
        {
            PatientName = record.PatientName,
            PatientId = record.PatientExternalId,
            Age = record.Age,
            Sex = record.Sex?.ToString(),
            ChiefComplaint = record.ChiefComplaint,
            Duration = record.Duration,
            Vitals = record.Vitals is null
                ? null
                : new VitalsDto
                {
                    BpSystolic = record.Vitals.Systolic,
                    BpDiastolic = record.Vitals.Diastolic
                },
            History = record.History.Select(h => h.Description).ToList(),
            Medications = record.Medications
                .Select(m => new MedicationDto
                {
                    Name = m.Name,
                    Dose = m.Dose,
                    Frequency = m.Frequency,
                    Action = m.Action?.ToString().ToLowerInvariant()
                })
                .ToList(),
            Investigations = record.Investigations.Select(i => i.Name).ToList(),
            Diagnosis = record.Diagnosis,
            FollowUpDate = record.FollowUpDate
        };
    }

    public static ClinicalRecordDto ToDto(ClinicalRecord record)
    {
        var data = ToData(record);
        return new ClinicalRecordDto(
            record.Id,
            record.PatientId,
            data.PatientName,
            data.PatientId,
            data.Age,
            data.Sex,
            data.ChiefComplaint,
            data.Duration,
            data.Diagnosis,
            data.FollowUpDate,
            data.Vitals,
            data.History,
            data.Medications,
            data.Investigations,
            record.Status,
            record.RawInput,
            record.Source,
            record.MissingRequiredFields(),
            record.IncompleteMedicationFields(),
            BuildAiMeta(record.AIProcessingLog),
            record.ClientRequestId,
            record.WorkflowExecutionId,
            record.CreatedAtUtc,
            record.UpdatedAtUtc,
            record.SubmittedAtUtc,
            record.ApprovedAtUtc,
            record.ApprovedByUserId,
            record.RejectionReason,
            record.RowVersion);
    }

    public static ClinicalRecordSummaryDto ToSummary(ClinicalRecord record) =>
        new(record.Id, record.PatientName, record.PatientExternalId, record.Age, record.ChiefComplaint,
            record.Status, record.AIProcessingLogId.HasValue, record.AIProcessingLog?.IsMock ?? false,
            record.MissingRequiredFields().Count, record.CreatedAtUtc, record.UpdatedAtUtc);

    public static ExtractionEnvelopeMeta? BuildAiMeta(Domain.AI.AIProcessingLog? log)
    {
        if (log is null)
        {
            return null;
        }

        var confidence = log.FieldResults.Count == 0
            ? 0
            : Math.Round(log.FieldResults.Average(f => f.Confidence), 2);

        return new ExtractionEnvelopeMeta(log.Provider, log.Model, log.PromptVersion, log.IsMock, log.DurationMs,
            log.Id, confidence, log.PromptTokens, log.CompletionTokens, log.CostUsd);
    }

    public static Sex ParseSex(string? sex) => sex?.Trim().ToLowerInvariant() switch
    {
        "male" => Sex.Male,
        "female" => Sex.Female,
        "other" => Sex.Other,
        _ => Sex.Unknown
    };

    public static MedicationAction? ParseAction(string? action) => action?.Trim().ToLowerInvariant() switch
    {
        "start" => MedicationAction.Start,
        "continue" => MedicationAction.Continue,
        "stop" => MedicationAction.Stop,
        _ => null
    };
}

public static class LogisticsMapping
{
    public static LogisticsBookingDraft ToDraft(LogisticsExtractionData data, Guid? customerId = null)
    {
        Dimensions? dimensions = null;
        if (data.Dimensions is { Length: not null, Width: not null, Height: not null, Unit: not null })
        {
            dimensions = new Dimensions(data.Dimensions.Length.Value, data.Dimensions.Width.Value,
                data.Dimensions.Height.Value, data.Dimensions.Unit);
        }

        return new LogisticsBookingDraft(
            customerId,
            data.CustomerName,
            data.Company,
            data.ContactPhone,
            data.ContactEmail,
            data.OriginCity,
            data.OriginPincode,
            data.DestinationCity,
            data.DestinationPincode,
            data.Commodity,
            data.PackageType,
            data.PackageCount,
            data.WeightKg,
            dimensions,
            data.Hazardous,
            data.PickupDate,
            data.VehicleType,
            data.InsuranceRequired);
    }

    public static LogisticsExtractionData ToData(LogisticsBooking booking)
    {
        return new LogisticsExtractionData
        {
            CustomerName = booking.CustomerName,
            Company = booking.Company,
            ContactPhone = booking.ContactPhone,
            ContactEmail = booking.ContactEmail,
            OriginCity = booking.OriginCity,
            OriginPincode = booking.OriginPincode,
            DestinationCity = booking.DestinationCity,
            DestinationPincode = booking.DestinationPincode,
            Commodity = booking.Commodity,
            PackageType = booking.PackageType,
            PackageCount = booking.PackageCount,
            WeightKg = booking.WeightKg,
            Dimensions = booking.Dimensions is null
                ? null
                : new DimensionsDto
                {
                    Length = booking.Dimensions.Length,
                    Width = booking.Dimensions.Width,
                    Height = booking.Dimensions.Height,
                    Unit = booking.Dimensions.Unit
                },
            Hazardous = booking.Hazardous,
            PickupDate = booking.PickupDate,
            VehicleType = booking.VehicleType,
            InsuranceRequired = booking.InsuranceRequired
        };
    }

    public static LogisticsBookingDto ToDto(LogisticsBooking booking)
    {
        var data = ToData(booking);
        return new LogisticsBookingDto(
            booking.Id,
            booking.CustomerId,
            data.CustomerName,
            data.Company,
            data.ContactPhone,
            data.ContactEmail,
            data.OriginCity,
            data.OriginPincode,
            data.DestinationCity,
            data.DestinationPincode,
            data.Commodity,
            data.PackageType,
            data.PackageCount,
            data.WeightKg,
            data.Dimensions,
            data.Hazardous,
            data.PickupDate,
            data.VehicleType,
            data.InsuranceRequired,
            booking.Status,
            booking.RawInput,
            booking.Source,
            booking.MissingRequiredFields(),
            ClinicalMapping.BuildAiMeta(booking.AIProcessingLog),
            booking.ClientRequestId,
            booking.WorkflowExecutionId,
            booking.CreatedAtUtc,
            booking.UpdatedAtUtc,
            booking.SubmittedAtUtc,
            booking.ConfirmedAtUtc,
            booking.ConfirmedByUserId,
            booking.CancellationReason,
            booking.RowVersion);
    }

    public static LogisticsBookingSummaryDto ToSummary(LogisticsBooking booking) =>
        new(booking.Id, booking.CustomerName, booking.Company, booking.OriginCity, booking.DestinationCity,
            booking.Commodity, booking.Status, booking.AIProcessingLogId.HasValue,
            booking.AIProcessingLog?.IsMock ?? false, booking.MissingRequiredFields().Count,
            booking.CreatedAtUtc, booking.UpdatedAtUtc);
}
