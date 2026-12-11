using System.Text.RegularExpressions;
using OrderBookingAgent.Application.DTOs;
using OrderBookingAgent.Application.Options;

namespace OrderBookingAgent.Application.Validation;

/// <summary>Pure, deterministic validation rules for customer, address and quantity inputs.</summary>
public static partial class InputValidator
{
    [GeneratedRegex(@"^[\p{L}][\p{L} .'\-]{1,99}$")]
    private static partial Regex NameRegex();

    [GeneratedRegex(@"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")]
    private static partial Regex EmailRegex();

    [GeneratedRegex(@"^[6-9]\d{9}$")]
    private static partial Regex IndianMobileRegex();

    [GeneratedRegex(@"^[1-9]\d{5}$")]
    private static partial Regex IndianPinRegex();

    [GeneratedRegex(@"^[A-Za-z0-9 \-]{3,10}$")]
    private static partial Regex GenericPostalRegex();

    public static IReadOnlyList<string> ValidateQuantity(int quantity, int maxPerLine)
    {
        if (quantity <= 0) return ["Quantity must be at least 1."];
        if (quantity > maxPerLine) return [$"Quantity cannot exceed {maxPerLine} units per product."];
        return [];
    }

    public static bool IsValidName(string? name) => !string.IsNullOrWhiteSpace(name) && NameRegex().IsMatch(name.Trim());

    public static bool IsValidEmail(string? email) =>
        !string.IsNullOrWhiteSpace(email) && email.Length <= 254 && EmailRegex().IsMatch(email.Trim());

    /// <summary>Normalizes Indian mobile numbers: strips spaces/dashes and an optional +91 / 0 prefix.</summary>
    public static string? NormalizePhone(string? phone)
    {
        if (string.IsNullOrWhiteSpace(phone)) return null;
        var digits = new string(phone.Where(char.IsDigit).ToArray());
        if (digits.Length == 12 && digits.StartsWith("91", StringComparison.Ordinal)) digits = digits[2..];
        if (digits.Length == 11 && digits.StartsWith('0')) digits = digits[1..];
        return IndianMobileRegex().IsMatch(digits) ? digits : null;
    }

    public static IReadOnlyList<string> ValidateCustomer(CustomerInfoInput? input)
    {
        var errors = new List<string>();
        if (input is null) return errors;
        if (input.Name is not null && !IsValidName(input.Name)) errors.Add("Customer name must be 2-100 letters.");
        if (input.Email is not null && !IsValidEmail(input.Email)) errors.Add("Email address is not valid.");
        if (input.Phone is not null && NormalizePhone(input.Phone) is null) errors.Add("Phone must be a valid 10-digit Indian mobile number.");
        return errors;
    }

    public static AddressValidationResultDto ValidateAddress(AddressDto? address, CommerceOptions options)
    {
        if (address is null) return new AddressValidationResultDto(false, null, ["Delivery address is required."]);

        var errors = new List<string>();
        var line1 = address.Line1?.Trim() ?? string.Empty;
        var city = address.City?.Trim() ?? string.Empty;
        var state = address.State?.Trim() ?? string.Empty;
        var postal = address.PostalCode?.Trim() ?? string.Empty;
        var country = string.IsNullOrWhiteSpace(address.Country) ? "India" : address.Country.Trim();
        var line2 = string.IsNullOrWhiteSpace(address.Line2) ? null : address.Line2.Trim();

        if (line1.Length is < 3 or > 200) errors.Add("Address line 1 must be 3-200 characters.");
        if (line2 is { Length: > 200 }) errors.Add("Address line 2 must be at most 200 characters.");
        if (city.Length is < 2 or > 100) errors.Add("City is required.");
        if (state.Length is < 2 or > 100) errors.Add("State is required.");

        var serviceable = options.ServiceableCountries.FirstOrDefault(c => string.Equals(c, country, StringComparison.OrdinalIgnoreCase));
        if (serviceable is null)
        {
            errors.Add($"We currently deliver only to: {string.Join(", ", options.ServiceableCountries)}.");
        }
        else
        {
            country = serviceable;
        }

        var isIndia = string.Equals(country, "India", StringComparison.OrdinalIgnoreCase);
        if (isIndia ? !IndianPinRegex().IsMatch(postal) : !GenericPostalRegex().IsMatch(postal))
        {
            errors.Add(isIndia ? "PIN code must be a valid 6-digit Indian PIN code." : "Postal code is not valid.");
        }

        return errors.Count == 0
            ? new AddressValidationResultDto(true, new AddressDto(line1, line2, city, state, postal, country), [])
            : new AddressValidationResultDto(false, null, errors);
    }
}
