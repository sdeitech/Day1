using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Platform.AI.Mock;

/// <summary>
/// Deterministic, rule-based logistics extractor used only when no real provider is configured.
/// It never fills a field without a matching phrase in the user text. Missing values stay null.
/// </summary>
internal static class MockLogisticsExtractor
{
    private static readonly RegexOptions Opt = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;

    public static string Extract(string prompt)
    {
        var text = PromptPayload.ExtractLogistics(prompt);
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var envelope = new MockEnvelope();

        foreach (var field in new[]
                 {
                     "customer_name", "company", "contact_phone", "contact_email", "origin_city",
                     "origin_pincode", "destination_city", "destination_pincode", "commodity",
                     "package_type", "package_count", "weight_kg", "dimensions", "hazardous",
                     "pickup_date", "vehicle_type", "insurance_required"
                 })
        {
            envelope.SetData(field, null);
        }

        envelope.Warn(
            "Mock provider: deterministic rule-based extraction. This is not a real AI model. Every value must be reviewed before confirming a booking.");

        if (string.IsNullOrWhiteSpace(text))
        {
            return envelope.Build();
        }

        ExtractCustomer(text, envelope);
        ExtractRoute(text, envelope);
        ExtractCargo(text, envelope);
        ExtractWeightAndDimensions(text, envelope);
        ExtractFlags(text, envelope);
        ExtractPickupDate(text, envelope, today);
        ExtractVehicle(text, envelope);

        return envelope.Build();
    }

    private static void ExtractCustomer(string text, MockEnvelope envelope)
    {
        var customer = Regex.Match(text,
            @"\b(?:customer|consignor|shipper|contact person)\s*(?:name)?\s*(?:is|:|-)\s*([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3})",
            Opt);
        if (customer.Success)
        {
            envelope.Set("customer_name", customer.Groups[1].Value.Trim(), 0.88, customer.Value);
        }

        var company = Regex.Match(text,
            @"\b(?:company|firm|organisation|organization|business)\s*(?:name)?\s*(?:is|:|-)\s*([^,.;\n]{2,100})",
            Opt);
        if (!company.Success)
        {
            company = Regex.Match(text,
                @"\b([A-Z][A-Za-z0-9&.'-]*(?:\s+[A-Z][A-Za-z0-9&.'-]*){0,5}\s+(?:Pvt\.?\s*Ltd\.?|Private\s+Limited|Ltd\.?|LLP|Inc\.?|Corp\.?|Industries|Logistics|Traders|Enterprises))\b",
                Opt);
        }

        if (company.Success)
        {
            var value = company.Groups[1].Value.Trim();
            envelope.Set("company", value, 0.85, company.Value);
        }

        var email = Regex.Match(text, @"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b");
        if (email.Success)
        {
            envelope.Set("contact_email", email.Value.ToLowerInvariant(), 0.95, email.Value);
        }

        var labelledPhone = Regex.Match(text,
            @"\b(?:phone|mobile|contact|tel|telephone)\s*(?:number)?\s*(?:is|:|-)?\s*(\+?\d[\d\s().-]{5,18}\d)",
            Opt);
        Phone? phone = labelledPhone.Success
            ? new Phone(labelledPhone.Groups[1].Value.Trim(), labelledPhone.Value)
            : MatchPhone(text, email.Value);
        if (phone is not null)
        {
            envelope.Set("contact_phone", phone.Value.Value.Trim(), 0.82, phone.Value.Evidence);
        }
    }

    private static Phone? MatchPhone(string text, string? email)
    {
        foreach (Match match in Regex.Matches(text, @"\+?\d[\d\s().-]{5,18}\d"))
        {
            if (!string.IsNullOrEmpty(email) &&
                match.Index <= text.IndexOf(email, StringComparison.OrdinalIgnoreCase) &&
                match.Index + match.Length >= text.IndexOf(email, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var digits = new string(match.Value.Where(char.IsDigit).ToArray());
            if (digits.Length is < 7 or > 15)
            {
                continue;
            }

            var tail = text[(match.Index + match.Length)..].TrimStart();
            if (tail.StartsWith("kg", StringComparison.OrdinalIgnoreCase) ||
                tail.StartsWith("kgs", StringComparison.OrdinalIgnoreCase) ||
                tail.StartsWith("kilogram", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            return new Phone(match.Value, match.Value);
        }

        return null;
    }

    private static void ExtractRoute(string text, MockEnvelope envelope)
    {
        var origin = Regex.Match(text,
            @"\b(?:from|origin(?:\s*city)?|pickup(?:\s+from|\s+at)?|collect(?:\s+from|\s+at)?)\s*(?:is|:|-)?\s*([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,2}?)(?=\s*(?:,|\.|;|\bto\b|\bpin\b|\d{6}|$))",
            Opt);
        var destination = Regex.Match(text,
            @"\b(?:to|destination(?:\s*city)?|\bdeliver(?:y|ed)?(?:\s+to|\s+at)?|drop(?:\s+at|\s+to)?|consignee(?:\s*city)?)\s*(?:is|:|-)?\s*([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,2}?)(?=\s*(?:,|\.|;|\bpin\b|\d{6}|$))",
            Opt);

        string? originCity = origin.Success ? origin.Groups[1].Value.Trim() : null;
        string? destinationCity = destination.Success ? destination.Groups[1].Value.Trim() : null;

        if (originCity is not null)
        {
            envelope.Set("origin_city", originCity, 0.85, origin.Value);
        }

        if (destinationCity is not null)
        {
            envelope.Set("destination_city", destinationCity, 0.85, destination.Value);
        }

        var originPin = Regex.Match(text,
            @"\b(?:origin|pickup|from)\s*(?:pin\s*code|pincode|postal\s*code|zip)\s*(?:is|:|-)?\s*(\d{6})\b",
            Opt);
        var destinationPin = Regex.Match(text,
            @"\b(?:destination|delivery|drop|consignee|to)\s*(?:pin\s*code|pincode|postal\s*code|zip)\s*(?:is|:|-)?\s*(\d{6})\b",
            Opt);

        var originCode = originPin.Success ? originPin.Groups[1].Value : PincodeAfter(text, originCity);
        var destinationCode = destinationPin.Success
            ? destinationPin.Groups[1].Value
            : PincodeAfter(text, destinationCity);

        if (originCode is null || destinationCode is null)
        {
            var allCodes = Regex.Matches(text, @"(?<!\d)(\d{6})(?!\d)")
                .Select(m => m.Groups[1].Value)
                .Distinct()
                .ToList();

            originCode ??= allCodes.ElementAtOrDefault(0);
            destinationCode ??= allCodes.ElementAtOrDefault(1);
        }

        if (originCode is not null)
        {
            envelope.Set("origin_pincode", originCode, 0.9,
                originPin.Success ? originPin.Value : originCity ?? originCode);
        }

        if (destinationCode is not null)
        {
            envelope.Set("destination_pincode", destinationCode, 0.9,
                destinationPin.Success ? destinationPin.Value : destinationCity ?? destinationCode);
        }
    }

    private static string? PincodeAfter(string text, string? city)
    {
        if (string.IsNullOrWhiteSpace(city))
        {
            return null;
        }

        var index = text.IndexOf(city, StringComparison.OrdinalIgnoreCase);
        if (index < 0)
        {
            return null;
        }

        var start = index + city.Length;
        var length = Math.Min(48, text.Length - start);
        if (length <= 0)
        {
            return null;
        }

        var segment = text.Substring(start, length);
        var match = Regex.Match(segment, @"(?<!\d)(\d{6})(?!\d)");
        return match.Success ? match.Groups[1].Value : null;
    }

    private static void ExtractCargo(string text, MockEnvelope envelope)
    {
        var package = Regex.Match(text,
            @"\b(\d{1,6})\s*(cartons?|boxes?|pallets?|packages?|pieces?|units?|crates?|bags?|drums?|rolls?|bundles?)\b",
            Opt);
        if (package.Success)
        {
            var count = int.Parse(package.Groups[1].Value, CultureInfo.InvariantCulture);
            envelope.Set("package_count", count, 0.92, package.Value);
            envelope.Set("package_type", Singular(package.Groups[2].Value), 0.9, package.Value);
        }
        else
        {
            var countOnly = Regex.Match(text,
                @"\b(?:package|parcel|item)\s*count\s*(?:is|:|-)?\s*(\d{1,6})\b", Opt);
            if (countOnly.Success)
            {
                envelope.Set("package_count", int.Parse(countOnly.Groups[1].Value, CultureInfo.InvariantCulture),
                    0.9, countOnly.Value);
            }
        }

        var commodity = Regex.Match(text,
            @"\b(?:commodity|goods|item|material|cargo)\s*(?:is|:|-)?\s*([A-Za-z][^,.;\n]{1,80}?)(?=\s+(?:from|to)\b|,|\.|;|\n|$)",
            Opt);
        if (!commodity.Success)
        {
            commodity = Regex.Match(text,
                @"\b\d{1,6}\s+(?:cartons?|boxes?|pallets?|packages?|pieces?|units?|crates?|bags?|drums?|rolls?|bundles?)\s+of\s+([A-Za-z][^,.;\n]{1,80}?)(?=\s+(?:from|to)\b|,|\.|;|\n|$)",
                Opt);
        }

        if (commodity.Success)
        {
            var value = Regex.Replace(commodity.Groups[1].Value.Trim(), @"^(?:are|is|of)\s+", string.Empty, Opt);
            if (value.Length >= 2)
            {
                envelope.Set("commodity", value, 0.82, commodity.Value);
            }
        }
    }

    private static void ExtractWeightAndDimensions(string text, MockEnvelope envelope)
    {
        var weight = Regex.Match(text,
            @"\b(\d+(?:\.\d+)?)\s*(?:kg|kgs|kilograms?|kilos?)\b", Opt);
        if (weight.Success &&
            decimal.TryParse(weight.Groups[1].Value, NumberStyles.Number, CultureInfo.InvariantCulture,
                out var weightValue))
        {
            envelope.Set("weight_kg", weightValue, 0.92, weight.Value);
        }

        var dimensions = Regex.Match(text,
            @"\b(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(cm|in|inch|inches)\b",
            Opt);
        if (!dimensions.Success)
        {
            return;
        }

        var length = decimal.Parse(dimensions.Groups[1].Value, CultureInfo.InvariantCulture);
        var width = decimal.Parse(dimensions.Groups[2].Value, CultureInfo.InvariantCulture);
        var height = decimal.Parse(dimensions.Groups[3].Value, CultureInfo.InvariantCulture);
        var unit = dimensions.Groups[4].Value.ToLowerInvariant() is "in" or "inch" or "inches" ? "in" : "cm";

        if (length > 0 && width > 0 && height > 0)
        {
            envelope.SetData("dimensions", new JsonObject
            {
                ["length"] = length,
                ["width"] = width,
                ["height"] = height,
                ["unit"] = unit
            });
            envelope.SetPath("dimensions.length", length, 0.88, dimensions.Value);
            envelope.SetPath("dimensions.width", width, 0.88, dimensions.Value);
            envelope.SetPath("dimensions.height", height, 0.88, dimensions.Value);
            envelope.SetPath("dimensions.unit", unit, 0.88, dimensions.Value);
        }
    }

    private static void ExtractFlags(string text, MockEnvelope envelope)
    {
        var nonHazardous = Regex.Match(text, @"\b(?:non[- ]?hazardous|not\s+hazardous|no\s+hazardous)\b", Opt);
        var hazardousValue = Regex.Match(text,
            @"\bhazardous\s*(?:status)?\s*(?:is|:|-)?\s*(yes|true|no|false)\b", Opt);
        var hazardousWord = Regex.Match(text, @"\b(?:hazardous|dangerous\s+goods)\b", Opt);

        if (nonHazardous.Success)
        {
            envelope.Set("hazardous", false, 0.9, nonHazardous.Value);
        }
        else if (hazardousValue.Success)
        {
            var value = hazardousValue.Groups[1].Value.Equals("yes", StringComparison.OrdinalIgnoreCase) ||
                        hazardousValue.Groups[1].Value.Equals("true", StringComparison.OrdinalIgnoreCase);
            envelope.Set("hazardous", value, 0.92, hazardousValue.Value);
        }
        else if (hazardousWord.Success && !IsQuestion(text, hazardousWord.Index, hazardousWord.Length))
        {
            envelope.Set("hazardous", true, 0.8, hazardousWord.Value);
        }

        var insured = Regex.Match(text,
            @"\b(?:insurance|insured)\s*(?:is\s*)?(?:required|needed|yes|true)\b", Opt);
        var uninsured = Regex.Match(text,
            @"\b(?:no\s+insurance|not\s+insured|uninsured)\b|\binsurance\s*(?:is\s*)?(?:not\s+required|no|false)\b",
            Opt);

        if (uninsured.Success)
        {
            envelope.Set("insurance_required", false, 0.88, uninsured.Value);
        }
        else if (insured.Success && !IsQuestion(text, insured.Index, insured.Length))
        {
            envelope.Set("insurance_required", true, 0.88, insured.Value);
        }
    }

    private static void ExtractPickupDate(string text, MockEnvelope envelope, DateOnly today)
    {
        var pickup = Regex.Match(text,
            @"\b(?:pickup|pick\s*up|collection|dispatch|ship(?:ment)?)\s*(?:date|on|at)?\s*(?:is|:|-)?\s*([^.;\n]{2,60})",
            Opt);
        if (!pickup.Success || pickup.Value.Contains('?'))
        {
            return;
        }

        var parsed = DateParser.Parse(pickup.Groups[1].Value, today);
        if (parsed.Date.HasValue)
        {
            envelope.Set("pickup_date", parsed.Date.Value.ToString("yyyy-MM-dd"),
                parsed.Inferred ? 0.6 : 0.9, pickup.Value, parsed.Inferred ? "inferred" : "explicit");
        }
        else
        {
            envelope.Warn("Pickup text was found but no specific date could be parsed. It remains missing.");
        }

        if (!string.IsNullOrWhiteSpace(parsed.Warning))
        {
            envelope.Warn(parsed.Warning);
        }
    }

    private static void ExtractVehicle(string text, MockEnvelope envelope)
    {
        var explicitVehicle = Regex.Match(text,
            @"\b(?:vehicle\s*type|vehicle)\s*(?:is|:|-)\s*([^,.;\n]{2,40})", Opt);
        if (explicitVehicle.Success)
        {
            envelope.Set("vehicle_type", explicitVehicle.Groups[1].Value.Trim(), 0.85, explicitVehicle.Value);
            return;
        }

        var vehicle = Regex.Match(text, @"\b(20|40)\s*ft\s*(container|trailer|truck)\b", Opt);
        if (vehicle.Success)
        {
            envelope.Set("vehicle_type", vehicle.Value, 0.82, vehicle.Value);
            return;
        }

        var generic = Regex.Match(text, @"\b(container|trailer|truck|tempo|lorry|van)\b", Opt);
        if (generic.Success)
        {
            envelope.Set("vehicle_type", generic.Value.ToLowerInvariant(), 0.65, generic.Value, "inferred");
        }
    }

    private static bool IsQuestion(string text, int index, int length)
    {
        var after = text[(index + length)..].TrimStart();
        return after.StartsWith('?') ||
               text[(index + length)..].Split('.', '\n')[0].Contains('?');
    }

    private static string Singular(string value)
    {
        var lower = value.ToLowerInvariant();
        if (lower.EndsWith("ies", StringComparison.Ordinal))
        {
            return lower[..^3] + "y";
        }

        if (lower.EndsWith("es", StringComparison.Ordinal) &&
            (lower.EndsWith("ches", StringComparison.Ordinal) ||
             lower.EndsWith("shes", StringComparison.Ordinal) ||
             lower.EndsWith("sses", StringComparison.Ordinal)))
        {
            return lower[..^2];
        }

        return lower.EndsWith('s') ? lower[..^1] : lower;
    }

    private readonly record struct Phone(string Value, string Evidence);
}
