using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.Extensions.Options;
using Platform.Application.Abstractions.AI;
using Platform.Application.Abstractions.Persistence;
using Platform.Application.Abstractions.Security;
using Platform.Application.Configuration;
using Platform.Application.DTOs;
using Platform.Application.Services.Extraction;
using Platform.Domain.Common;

namespace Platform.Application.Services.Logistics;

public sealed partial class LogisticsExtractionService : BaseExtractionService<LogisticsExtractionData>,
    ILogisticsExtractionService
{
    private static readonly string[] Required =
    {
        "customer_name", "company", "contact_phone", "origin_city", "origin_pincode",
        "destination_city", "destination_pincode", "commodity", "package_count", "weight_kg",
        "hazardous", "pickup_date"
    };

    public LogisticsExtractionService(ILLMProvider llm, IPromptProvider prompts,
        IStructuredOutputValidator validator, IInputSanitizer sanitizer, IApplicationDbContext db,
        ICurrentUser currentUser, IOptions<AIOptions> options)
        : base(llm, prompts, validator, sanitizer, db, currentUser, options)
    {
    }

    protected override WorkflowType Workflow => WorkflowType.Logistics;
    protected override IReadOnlyList<string> RequiredPaths => Required;

    protected override IReadOnlyList<string> AdditionalMissingFields(LogisticsExtractionData data) =>
        Array.Empty<string>();

    protected override IReadOnlyList<ExtractionConflictDto> DetectConflicts(LogisticsExtractionData data, Envelope envelope)
    {
        var conflicts = envelope.Conflicts
            .Where(c => !string.IsNullOrWhiteSpace(c.Field))
            .Select(c => new ExtractionConflictDto(c.Field, string.IsNullOrWhiteSpace(c.Message)
                ? "The provider flagged this value as conflicting."
                : c.Message))
            .ToList();

        if (data.OriginCity is not null && data.DestinationCity is not null &&
            data.OriginCity.Equals(data.DestinationCity, StringComparison.OrdinalIgnoreCase))
        {
            conflicts.Add(new ExtractionConflictDto("destination_city",
                "Origin and destination cities are the same. Confirm the route."));
        }

        if (data.OriginPincode is not null && !PincodeRegex().IsMatch(data.OriginPincode))
        {
            conflicts.Add(new ExtractionConflictDto("origin_pincode", "PIN code must contain exactly 6 digits."));
        }

        if (data.DestinationPincode is not null && !PincodeRegex().IsMatch(data.DestinationPincode))
        {
            conflicts.Add(new ExtractionConflictDto("destination_pincode", "PIN code must contain exactly 6 digits."));
        }

        if (data.ContactEmail is not null && !EmailRegex().IsMatch(data.ContactEmail))
        {
            conflicts.Add(new ExtractionConflictDto("contact_email", "Email address is not valid."));
        }

        if (data.ContactPhone is not null && !PhoneRegex().IsMatch(data.ContactPhone))
        {
            conflicts.Add(new ExtractionConflictDto("contact_phone", "Phone number is not valid."));
        }

        if (data.PackageCount is <= 0)
        {
            conflicts.Add(new ExtractionConflictDto("package_count", "Package count must be a positive integer."));
        }

        if (data.WeightKg is <= 0)
        {
            conflicts.Add(new ExtractionConflictDto("weight_kg", "Weight must be greater than zero."));
        }

        if (data.PickupDate.HasValue && data.PickupDate.Value < DateOnly.FromDateTime(DateTime.UtcNow))
        {
            conflicts.Add(new ExtractionConflictDto("pickup_date", "Pickup date cannot be in the past."));
        }

        if (data.Dimensions is not null)
        {
            var dim = data.Dimensions;
            if (dim.Length is null || dim.Width is null || dim.Height is null ||
                dim.Length <= 0 || dim.Width <= 0 || dim.Height <= 0)
            {
                conflicts.Add(new ExtractionConflictDto("dimensions",
                    "Dimensions require positive length, width and height."));
            }

            if (dim.Unit is not ("cm" or "in"))
            {
                conflicts.Add(new ExtractionConflictDto("dimensions.unit", "Dimension unit must be cm or in."));
            }
        }

        return conflicts;
    }

    protected override LogisticsExtractionData Normalize(LogisticsExtractionData data, List<string> warnings)
    {
        data.CustomerName = Clean(data.CustomerName);
        data.Company = Clean(data.Company);
        data.ContactPhone = NormalizePhone(data.ContactPhone);
        data.ContactEmail = Clean(data.ContactEmail)?.ToLowerInvariant();
        data.OriginCity = Clean(data.OriginCity);
        data.OriginPincode = NormalizePincode(data.OriginPincode);
        data.DestinationCity = Clean(data.DestinationCity);
        data.DestinationPincode = NormalizePincode(data.DestinationPincode);
        data.Commodity = Clean(data.Commodity);
        data.PackageType = Clean(data.PackageType)?.ToLowerInvariant();
        data.VehicleType = Clean(data.VehicleType);

        if (data.Dimensions is not null)
        {
            data.Dimensions.Unit = NormalizeUnit(data.Dimensions.Unit, warnings);
        }

        if (data.PickupDate.HasValue && data.PickupDate.Value.Year < 2000)
        {
            warnings.Add("Pickup date was extracted with an implausible year. Verify it before confirming.");
        }

        return data;
    }

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static string? NormalizePhone(string? phone)
    {
        if (string.IsNullOrWhiteSpace(phone))
        {
            return null;
        }

        var hasPlus = phone.TrimStart().StartsWith('+');
        var digits = new string(phone.Where(char.IsDigit).ToArray());
        if (digits.Length == 0)
        {
            return null;
        }

        return hasPlus ? "+" + digits : digits;
    }

    private static string? NormalizePincode(string? pincode)
    {
        if (string.IsNullOrWhiteSpace(pincode))
        {
            return null;
        }

        return new string(pincode.Where(char.IsDigit).ToArray());
    }

    private static string? NormalizeUnit(string? unit, List<string> warnings)
    {
        if (string.IsNullOrWhiteSpace(unit))
        {
            return null;
        }

        return unit.Trim().ToLowerInvariant() switch
        {
            "cm" or "centimeter" or "centimeters" or "centimetre" or "centimetres" => "cm",
            "in" or "inch" or "inches" or "\"" => "in",
            _ => UnknownUnit(warnings, unit)
        };
    }

    private static string? UnknownUnit(List<string> warnings, string unit)
    {
        warnings.Add($"Unrecognised dimension unit '{unit}'. Use cm or in.");
        return null;
    }

    [GeneratedRegex(@"^\d{6}$")]
    private static partial Regex PincodeRegex();

    [GeneratedRegex(@"^[^@\s]+@[^@\s]+\.[^@\s]+$", RegexOptions.IgnoreCase)]
    private static partial Regex EmailRegex();

    [GeneratedRegex(@"^\+?\d{7,15}$")]
    private static partial Regex PhoneRegex();
}
