using Platform.Domain.Common;
using Platform.Shared.Primitives;

namespace Platform.Domain.Logistics;

/// <summary>
/// A logistics booking. Hazardous and insurance remain nullable until known so "missing" is never
/// confused with a legitimate false answer.
/// </summary>
public sealed class LogisticsBooking : ConcurrencyEntity
{
    private LogisticsBooking()
    {
    }

    public LogisticsBooking(string rawInput, InputSource source, string? clientRequestId)
    {
        RawInput = rawInput ?? string.Empty;
        Source = source;
        ClientRequestId = string.IsNullOrWhiteSpace(clientRequestId) ? null : clientRequestId.Trim();
        Status = BookingStatus.Draft;
    }

    public Guid? CustomerId { get; private set; }
    public Customer? Customer { get; private set; }

    public string? CustomerName { get; private set; }
    public string? Company { get; private set; }
    public string? ContactPhone { get; private set; }
    public string? ContactEmail { get; private set; }
    public string? OriginCity { get; private set; }
    public string? OriginPincode { get; private set; }
    public string? DestinationCity { get; private set; }
    public string? DestinationPincode { get; private set; }
    public string? Commodity { get; private set; }
    public string? PackageType { get; private set; }
    public int? PackageCount { get; private set; }
    public decimal? WeightKg { get; private set; }
    public Dimensions? Dimensions { get; private set; }
    public bool? Hazardous { get; private set; }
    public DateOnly? PickupDate { get; private set; }
    public string? VehicleType { get; private set; }
    public bool? InsuranceRequired { get; private set; }

    public string RawInput { get; private set; } = string.Empty;
    public InputSource Source { get; private set; }
    public BookingStatus Status { get; private set; }
    public Guid? AIProcessingLogId { get; private set; }
    public AI.AIProcessingLog? AIProcessingLog { get; private set; }
    public Guid? WorkflowExecutionId { get; private set; }
    public string? ClientRequestId { get; private set; }
    public DateTime? SubmittedAtUtc { get; private set; }
    public DateTime? ConfirmedAtUtc { get; private set; }
    public Guid? ConfirmedByUserId { get; private set; }
    public string? CancellationReason { get; private set; }

    public ICollection<LogisticsBookingVersion> Versions { get; private set; } = new List<LogisticsBookingVersion>();
    public ICollection<LogisticsReviewLog> ReviewLogs { get; private set; } = new List<LogisticsReviewLog>();

    public IReadOnlyList<string> MissingRequiredFields()
    {
        var missing = new List<string>();
        if (string.IsNullOrWhiteSpace(CustomerName)) missing.Add("customer_name");
        if (string.IsNullOrWhiteSpace(Company)) missing.Add("company");
        if (string.IsNullOrWhiteSpace(ContactPhone)) missing.Add("contact_phone");
        if (string.IsNullOrWhiteSpace(OriginCity)) missing.Add("origin_city");
        if (string.IsNullOrWhiteSpace(OriginPincode)) missing.Add("origin_pincode");
        if (string.IsNullOrWhiteSpace(DestinationCity)) missing.Add("destination_city");
        if (string.IsNullOrWhiteSpace(DestinationPincode)) missing.Add("destination_pincode");
        if (string.IsNullOrWhiteSpace(Commodity)) missing.Add("commodity");
        if (!PackageCount.HasValue) missing.Add("package_count");
        if (!WeightKg.HasValue) missing.Add("weight_kg");
        if (!Hazardous.HasValue) missing.Add("hazardous");
        if (!PickupDate.HasValue) missing.Add("pickup_date");
        return missing;
    }

    public void ApplyDraft(LogisticsBookingDraft draft)
    {
        CustomerId = draft.CustomerId;
        CustomerName = Clean(draft.CustomerName);
        Company = Clean(draft.Company);
        ContactPhone = Clean(draft.ContactPhone);
        ContactEmail = Clean(draft.ContactEmail);
        OriginCity = Clean(draft.OriginCity);
        OriginPincode = Clean(draft.OriginPincode);
        DestinationCity = Clean(draft.DestinationCity);
        DestinationPincode = Clean(draft.DestinationPincode);
        Commodity = Clean(draft.Commodity);
        PackageType = Clean(draft.PackageType);
        PackageCount = draft.PackageCount;
        WeightKg = draft.WeightKg;
        Dimensions = draft.Dimensions;
        Hazardous = draft.Hazardous;
        PickupDate = draft.PickupDate;
        VehicleType = Clean(draft.VehicleType);
        InsuranceRequired = draft.InsuranceRequired;
        Touch("system");
    }

    public void LinkCustomer(Guid customerId) => CustomerId = customerId;

    public void Submit(string actor)
    {
        var missing = MissingRequiredFields();
        if (missing.Count > 0)
        {
            throw new BusinessRuleException("missing_required_fields",
                "Complete all mandatory booking fields before submitting.",
                missing.ToDictionary(x => x, _ => new[] { "This field is mandatory." }));
        }

        Status = BookingStatus.PendingReview;
        SubmittedAtUtc = DateTime.UtcNow;
        CancellationReason = null;
        Touch(actor);
    }

    public void Confirm(string actor, Guid confirmerId)
    {
        if (Status != BookingStatus.PendingReview)
        {
            throw new BusinessRuleException("invalid_transition",
                "Only a booking pending review can be confirmed.");
        }

        var missing = MissingRequiredFields();
        if (missing.Count > 0)
        {
            throw new BusinessRuleException("missing_required_fields",
                "The booking still has missing mandatory fields.",
                missing.ToDictionary(x => x, _ => new[] { "This field is mandatory." }));
        }

        Status = BookingStatus.Confirmed;
        ConfirmedAtUtc = DateTime.UtcNow;
        ConfirmedByUserId = confirmerId;
        Touch(actor);
    }

    public void Cancel(string actor, string reason)
    {
        if (Status == BookingStatus.Confirmed)
        {
            throw new BusinessRuleException("invalid_transition", "A confirmed booking cannot be cancelled here.");
        }

        if (string.IsNullOrWhiteSpace(reason))
        {
            throw new BusinessRuleException("reason_required", "A cancellation reason is required.");
        }

        Status = BookingStatus.Cancelled;
        CancellationReason = reason.Trim();
        Touch(actor);
    }

    public void ReopenForReview(string actor)
    {
        if (Status == BookingStatus.Draft)
        {
            return;
        }

        Status = BookingStatus.Draft;
        ConfirmedAtUtc = null;
        ConfirmedByUserId = null;
        CancellationReason = null;
        Touch(actor);
    }

    public void SetAIProcessingLog(Guid id) => AIProcessingLogId = id;

    public void LinkWorkflowExecution(Guid id) => WorkflowExecutionId = id;

    public void SetRawInput(string rawInput) => RawInput = rawInput ?? string.Empty;

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}

public sealed record LogisticsBookingDraft(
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
    Dimensions? Dimensions,
    bool? Hazardous,
    DateOnly? PickupDate,
    string? VehicleType,
    bool? InsuranceRequired);
