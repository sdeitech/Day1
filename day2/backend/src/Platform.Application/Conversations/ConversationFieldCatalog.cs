using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Platform.Application.Json;
using Platform.Domain.Common;

namespace Platform.Application.Conversations;

public enum ConversationFieldKind
{
    Text,
    Integer,
    Decimal,
    Boolean,
    Date,
    Enum,
    StringArray,
    MedicationArray,
    Object
}

public sealed record ConversationFieldDefinition(
    string Path,
    string Label,
    ConversationFieldKind Kind,
    bool Required,
    string Question,
    IReadOnlyList<string>? AllowedValues = null,
    decimal? Minimum = null,
    decimal? Maximum = null,
    int MaxLength = 1000);

/// <summary>
/// The canonical field set for each workflow. Required paths here match the domain invariants;
/// optional fields are never asked about automatically, which keeps the conversation focused.
/// </summary>
public static class ConversationFieldCatalog
{
    private static readonly IReadOnlyList<ConversationFieldDefinition> ClinicalFields = new[]
    {
        new ConversationFieldDefinition("patient_name", "Patient name", ConversationFieldKind.Text, true,
            "What is the patient's full name?", MaxLength: 200),
        new ConversationFieldDefinition("patient_id", "Patient ID", ConversationFieldKind.Text, true,
            "What is the patient ID, MRN or UHID?", MaxLength: 100),
        new ConversationFieldDefinition("age", "Age", ConversationFieldKind.Integer, true,
            "How old is the patient?", Minimum: 0, Maximum: 150),
        new ConversationFieldDefinition("sex", "Sex", ConversationFieldKind.Enum, true,
            "What is the patient's sex: male, female or other?",
            new[] { "Male", "Female", "Other" }),
        new ConversationFieldDefinition("chief_complaint", "Chief complaint", ConversationFieldKind.Text, true,
            "What is the patient's main complaint?", MaxLength: 1000),
        new ConversationFieldDefinition("duration", "Duration", ConversationFieldKind.Text, true,
            "How long has the complaint lasted?", MaxLength: 100),
        new ConversationFieldDefinition("vitals.bp_systolic", "Systolic BP", ConversationFieldKind.Integer, false,
            "What is the systolic blood pressure?", Minimum: 40, Maximum: 300),
        new ConversationFieldDefinition("vitals.bp_diastolic", "Diastolic BP", ConversationFieldKind.Integer, false,
            "What is the diastolic blood pressure?", Minimum: 20, Maximum: 200),
        new ConversationFieldDefinition("history", "Medical history", ConversationFieldKind.StringArray, false,
            "What relevant medical history should be recorded?", MaxLength: 500),
        new ConversationFieldDefinition("medications", "Medications", ConversationFieldKind.MedicationArray, false,
            "Which medications were started, continued or stopped?", MaxLength: 200),
        new ConversationFieldDefinition("investigations", "Investigations", ConversationFieldKind.StringArray, false,
            "Which investigations were ordered or reviewed?", MaxLength: 300),
        new ConversationFieldDefinition("diagnosis", "Diagnosis", ConversationFieldKind.Text, false,
            "What diagnosis or impression was documented?", MaxLength: 1000),
        new ConversationFieldDefinition("follow_up_date", "Follow-up date", ConversationFieldKind.Date, false,
            "When is the follow-up date?")
    };

    private static readonly IReadOnlyList<ConversationFieldDefinition> LogisticsFields = new[]
    {
        new ConversationFieldDefinition("customer_name", "Customer name", ConversationFieldKind.Text, true,
            "What is the customer's full name?", MaxLength: 200),
        new ConversationFieldDefinition("company", "Company", ConversationFieldKind.Text, true,
            "Which company is the pickup for?", MaxLength: 200),
        new ConversationFieldDefinition("contact_phone", "Contact phone", ConversationFieldKind.Text, true,
            "What is the contact phone number?", MaxLength: 20),
        new ConversationFieldDefinition("origin_city", "Origin city", ConversationFieldKind.Text, true,
            "Which city should the shipment be collected from?", MaxLength: 150),
        new ConversationFieldDefinition("origin_pincode", "Origin PIN code", ConversationFieldKind.Text, true,
            "What is the 6-digit origin PIN code?", MaxLength: 6),
        new ConversationFieldDefinition("destination_city", "Destination city", ConversationFieldKind.Text, true,
            "Which city should the shipment be delivered to?", MaxLength: 150),
        new ConversationFieldDefinition("destination_pincode", "Destination PIN code", ConversationFieldKind.Text,
            true, "What is the 6-digit destination PIN code?", MaxLength: 6),
        new ConversationFieldDefinition("commodity", "Commodity", ConversationFieldKind.Text, true,
            "What commodity is being shipped?", MaxLength: 1000),
        new ConversationFieldDefinition("package_count", "Package count", ConversationFieldKind.Integer, true,
            "How many packages are there?", Minimum: 1, Maximum: 1000000),
        new ConversationFieldDefinition("weight_kg", "Weight (kg)", ConversationFieldKind.Decimal, true,
            "What is the total weight in kilograms?", Minimum: 0.001m, Maximum: 100000000m),
        new ConversationFieldDefinition("hazardous", "Hazardous", ConversationFieldKind.Boolean, true,
            "Is the shipment hazardous?"),
        new ConversationFieldDefinition("pickup_date", "Pickup date", ConversationFieldKind.Date, true,
            "When should the shipment be picked up?"),
        new ConversationFieldDefinition("contact_email", "Contact email", ConversationFieldKind.Text, false,
            "What is the contact email address, if any?", MaxLength: 300),
        new ConversationFieldDefinition("package_type", "Package type", ConversationFieldKind.Text, false,
            "What type of packages are these, for example cartons or pallets?", MaxLength: 100),
        new ConversationFieldDefinition("dimensions", "Dimensions", ConversationFieldKind.Object, false,
            "What are the package dimensions (length x width x height, cm or in)?"),
        new ConversationFieldDefinition("vehicle_type", "Vehicle type", ConversationFieldKind.Text, false,
            "What vehicle type is required, if any?", MaxLength: 100),
        new ConversationFieldDefinition("insurance_required", "Insurance", ConversationFieldKind.Boolean, false,
            "Is insurance required?")
    };

    public static IReadOnlyList<ConversationFieldDefinition> For(WorkflowType workflow) =>
        workflow == WorkflowType.Clinical ? ClinicalFields : LogisticsFields;

    public static ConversationFieldDefinition? Find(WorkflowType workflow, string path) =>
        For(workflow).FirstOrDefault(f => f.Path.Equals(path, StringComparison.OrdinalIgnoreCase));

    public static IReadOnlyList<string> RequiredPaths(WorkflowType workflow) =>
        For(workflow).Where(f => f.Required).Select(f => f.Path).ToList();

    public static string Label(WorkflowType workflow, string path) =>
        Find(workflow, path)?.Label ?? path.Replace('_', ' ');

    public static string Question(WorkflowType workflow, string path) =>
        Find(workflow, path)?.Question ?? $"What value should be used for {Label(workflow, path)}?";

    public static bool TryNormalize(ConversationFieldDefinition field, JsonNode? raw, out JsonNode? normalized,
        out string? error)
    {
        normalized = null;
        error = null;

        if (raw is null)
        {
            return true;
        }

        switch (field.Kind)
        {
            case ConversationFieldKind.Text:
                return NormalizeText(field, raw, out normalized, out error);
            case ConversationFieldKind.Integer:
                return NormalizeInteger(field, raw, out normalized, out error);
            case ConversationFieldKind.Decimal:
                return NormalizeDecimal(field, raw, out normalized, out error);
            case ConversationFieldKind.Boolean:
                return NormalizeBoolean(raw, out normalized, out error);
            case ConversationFieldKind.Date:
                return NormalizeDate(raw, out normalized, out error);
            case ConversationFieldKind.Enum:
                return NormalizeEnum(field, raw, out normalized, out error);
            case ConversationFieldKind.StringArray:
                return NormalizeStringArray(raw, out normalized, out error);
            case ConversationFieldKind.MedicationArray:
                return NormalizeMedications(raw, out normalized, out error);
            case ConversationFieldKind.Object:
                normalized = raw.DeepClone();
                return true;
            default:
                error = "Unsupported field type.";
                return false;
        }
    }

    private static bool NormalizeText(ConversationFieldDefinition field, JsonNode raw, out JsonNode? normalized,
        out string? error)
    {
        normalized = null;
        error = null;
        var text = AsString(raw)?.Trim();
        if (string.IsNullOrWhiteSpace(text))
        {
            return true;
        }

        if (text.Length > field.MaxLength)
        {
            error = $"'{field.Label}' must be at most {field.MaxLength} characters.";
            return false;
        }

        if (field.Path.EndsWith("pincode", StringComparison.OrdinalIgnoreCase))
        {
            var digits = new string(text.Where(char.IsDigit).ToArray());
            if (!Regex.IsMatch(digits, @"^\d{6}$"))
            {
                error = $"{field.Label} must contain exactly 6 digits.";
                return false;
            }

            normalized = JsonValue.Create(digits);
            return true;
        }

        if (field.Path.Equals("contact_phone", StringComparison.OrdinalIgnoreCase))
        {
            var hasPlus = text.TrimStart().StartsWith('+');
            var digits = new string(text.Where(char.IsDigit).ToArray());
            if (!Regex.IsMatch(digits, @"^\d{7,15}$"))
            {
                error = "Contact phone must contain 7 to 15 digits, optionally prefixed with +.";
                return false;
            }

            normalized = JsonValue.Create(hasPlus ? "+" + digits : digits);
            return true;
        }

        if (field.Path.Equals("contact_email", StringComparison.OrdinalIgnoreCase) &&
            !Regex.IsMatch(text, @"^[^@\s]+@[^@\s]+\.[^@\s]+$", RegexOptions.IgnoreCase))
        {
            error = "Contact email is not a valid email address.";
            return false;
        }

        normalized = JsonValue.Create(text);
        return true;
    }

    private static bool NormalizeInteger(ConversationFieldDefinition field, JsonNode raw, out JsonNode? normalized,
        out string? error)
    {
        normalized = null;
        error = null;
        if (!TryDecimal(AsString(raw), out var value) || value != decimal.Truncate(value))
        {
            error = $"{field.Label} must be a whole number.";
            return false;
        }

        if (field.Minimum.HasValue && value < field.Minimum.Value)
        {
            error = $"{field.Label} must be at least {field.Minimum.Value}.";
            return false;
        }

        if (field.Maximum.HasValue && value > field.Maximum.Value)
        {
            error = $"{field.Label} must be at most {field.Maximum.Value}.";
            return false;
        }

        normalized = JsonValue.Create((int)value);
        return true;
    }

    private static bool NormalizeDecimal(ConversationFieldDefinition field, JsonNode raw, out JsonNode? normalized,
        out string? error)
    {
        normalized = null;
        error = null;
        if (!TryDecimal(AsString(raw), out var value))
        {
            error = $"{field.Label} must be a number.";
            return false;
        }

        if (field.Minimum.HasValue && value < field.Minimum.Value)
        {
            error = $"{field.Label} must be greater than zero.";
            return false;
        }

        if (field.Maximum.HasValue && value > field.Maximum.Value)
        {
            error = $"{field.Label} is outside the supported range.";
            return false;
        }

        normalized = JsonValue.Create(value);
        return true;
    }

    private static bool NormalizeBoolean(JsonNode raw, out JsonNode? normalized, out string? error)
    {
        normalized = null;
        error = null;
        if (raw is JsonValue value && value.TryGetValue<bool>(out var boolean))
        {
            normalized = JsonValue.Create(boolean);
            return true;
        }

        var text = AsString(raw)?.Trim().ToLowerInvariant();
        if (text is "yes" or "y" or "true" or "1" or "required" or "hazardous")
        {
            normalized = JsonValue.Create(true);
            return true;
        }

        if (text is "no" or "n" or "false" or "0" or "not required" or "non-hazardous" or "non hazardous")
        {
            normalized = JsonValue.Create(false);
            return true;
        }

        error = "Please answer yes or no.";
        return false;
    }

    private static bool NormalizeDate(JsonNode raw, out JsonNode? normalized, out string? error)
    {
        normalized = null;
        error = null;
        var text = AsString(raw)?.Trim();
        if (string.IsNullOrWhiteSpace(text))
        {
            return true;
        }

        if (!ConversationDateParser.TryParse(text, out var date))
        {
            error = "Please provide a specific date, for example 2026-12-20, 20 Dec 2026 or tomorrow.";
            return false;
        }

        normalized = JsonValue.Create(date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
        return true;
    }

    private static bool NormalizeEnum(ConversationFieldDefinition field, JsonNode raw, out JsonNode? normalized,
        out string? error)
    {
        normalized = null;
        error = null;
        var text = AsString(raw)?.Trim().ToLowerInvariant();
        if (string.IsNullOrWhiteSpace(text))
        {
            return true;
        }

        string? mapped = field.Path.Equals("sex", StringComparison.OrdinalIgnoreCase)
            ? text switch
            {
                "male" or "m" or "man" or "boy" => "Male",
                "female" or "f" or "woman" or "girl" => "Female",
                "other" or "non-binary" or "nonbinary" => "Other",
                _ => null
            }
            : field.AllowedValues?.FirstOrDefault(v => v.Equals(text, StringComparison.OrdinalIgnoreCase));

        if (mapped is null)
        {
            error = $"Use one of: {string.Join(", ", field.AllowedValues ?? Array.Empty<string>())}.";
            return false;
        }

        normalized = JsonValue.Create(mapped);
        return true;
    }

    private static bool NormalizeStringArray(JsonNode raw, out JsonNode? normalized, out string? error)
    {
        normalized = null;
        error = null;
        var items = new List<string>();
        if (raw is JsonArray array)
        {
            foreach (var item in array)
            {
                var value = AsString(item)?.Trim();
                if (!string.IsNullOrWhiteSpace(value))
                {
                    items.Add(value);
                }
            }
        }
        else
        {
            var value = AsString(raw)?.Trim();
            if (!string.IsNullOrWhiteSpace(value))
            {
                items.AddRange(value.Split(new[] { ',', ';' }, StringSplitOptions.RemoveEmptyEntries)
                    .Select(v => v.Trim()).Where(v => v.Length > 0));
            }
        }

        var result = new JsonArray();
        foreach (var item in items.Distinct(StringComparer.OrdinalIgnoreCase))
        {
            result.Add(item);
        }

        normalized = result;
        return true;
    }

    private static bool NormalizeMedications(JsonNode raw, out JsonNode? normalized, out string? error)
    {
        normalized = null;
        error = null;
        if (raw is not JsonArray array)
        {
            error = "Medications must be provided as a list.";
            return false;
        }

        var result = new JsonArray();
        foreach (var item in array)
        {
            if (item is not JsonObject medication)
            {
                continue;
            }

            var name = AsString(medication["name"])?.Trim();
            if (string.IsNullOrWhiteSpace(name))
            {
                continue;
            }

            var dose = AsString(medication["dose"])?.Trim();
            var frequency = AsString(medication["frequency"])?.Trim();
            var action = AsString(medication["action"])?.Trim().ToLowerInvariant();
            if (action is not (null or "start" or "continue" or "stop"))
            {
                error = $"Medication '{name}' has an invalid action. Use start, continue or stop.";
                return false;
            }

            result.Add(new JsonObject
            {
                ["name"] = name,
                ["dose"] = string.IsNullOrWhiteSpace(dose) ? null : dose,
                ["frequency"] = string.IsNullOrWhiteSpace(frequency) ? null : frequency,
                ["action"] = string.IsNullOrWhiteSpace(action) ? null : action
            });
        }

        normalized = result;
        return true;
    }

    public static string? AsString(JsonNode? node)
    {
        if (node is null)
        {
            return null;
        }

        if (node is JsonValue value)
        {
            if (value.TryGetValue<string>(out var text))
            {
                return text;
            }

            if (value.TryGetValue<bool>(out var boolean))
            {
                return boolean ? "true" : "false";
            }

            if (value.TryGetValue<int>(out var integer))
            {
                return integer.ToString(CultureInfo.InvariantCulture);
            }

            if (value.TryGetValue<decimal>(out var number))
            {
                return number.ToString(CultureInfo.InvariantCulture);
            }

            if (value.TryGetValue<double>(out var dbl))
            {
                return dbl.ToString(CultureInfo.InvariantCulture);
            }
        }

        return node.ToJsonString().Trim('"');
    }

    private static bool TryDecimal(string? text, out decimal value)
    {
        value = 0;
        if (string.IsNullOrWhiteSpace(text))
        {
            return false;
        }

        var cleaned = text.Replace(",", string.Empty).Trim();
        return decimal.TryParse(cleaned, NumberStyles.Number, CultureInfo.InvariantCulture, out value);
    }
}

internal static class ConversationDateParser
{
    private static readonly string[] Formats =
    {
        "yyyy-MM-dd", "yyyy/MM/dd", "dd-MM-yyyy", "d-M-yyyy", "dd/MM/yyyy", "d/M/yyyy",
        "d MMM yyyy", "d MMMM yyyy", "MMM d yyyy", "MMMM d yyyy", "d MMM", "d MMMM"
    };

    public static bool TryParse(string text, out DateOnly date)
    {
        date = default;
        var value = text.Trim();
        var lower = value.ToLowerInvariant();
        var today = DateOnly.FromDateTime(DateTime.UtcNow);

        if (lower == "today")
        {
            date = today;
            return true;
        }

        if (lower == "tomorrow")
        {
            date = today.AddDays(1);
            return true;
        }

        if (lower.Contains("day after tomorrow", StringComparison.Ordinal))
        {
            date = today.AddDays(2);
            return true;
        }

        var relative = Regex.Match(value,
            @"(?:in|after|within)\s+(\d{1,3})\s*(day|days|week|weeks|month|months|year|years)",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        if (relative.Success)
        {
            var amount = int.Parse(relative.Groups[1].Value, CultureInfo.InvariantCulture);
            var unit = relative.Groups[2].Value.ToLowerInvariant();
            date = unit.StartsWith("week", StringComparison.Ordinal) ? today.AddDays(amount * 7)
                : unit.StartsWith("month", StringComparison.Ordinal) ? today.AddMonths(amount)
                : unit.StartsWith("year", StringComparison.Ordinal) ? today.AddYears(amount)
                : today.AddDays(amount);
            return true;
        }

        if (lower.Contains("next week", StringComparison.Ordinal))
        {
            date = today.AddDays(7);
            return true;
        }

        if (lower.Contains("next month", StringComparison.Ordinal))
        {
            date = today.AddMonths(1);
            return true;
        }

        foreach (var format in Formats)
        {
            if (!DateTime.TryParseExact(value, format, CultureInfo.InvariantCulture, DateTimeStyles.None,
                    out var parsed))
            {
                continue;
            }

            var hasYear = Regex.IsMatch(value, @"\b\d{4}\b");
            date = DateOnly.FromDateTime(parsed);
            if (!hasYear && date < today)
            {
                date = date.AddYears(1);
            }

            return true;
        }

        return false;
    }
}
