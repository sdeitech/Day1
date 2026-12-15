using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Platform.Application.DTOs;
using Platform.Application.Json;
using Platform.Domain.Common;

namespace Platform.Application.Conversations;

/// <summary>Persisted per-field state. A value is only present when it came from the user or was confirmed by the user.</summary>
public sealed class ConversationFieldState
{
    public JsonNode? Value { get; set; }
    public string Status { get; set; } = "missing";
    public string? Source { get; set; }
    public double? Confidence { get; set; }
    public string? ConflictMessage { get; set; }
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}

public static class ConversationStateStore
{
    private static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true
    };

    public static Dictionary<string, ConversationFieldState> Load(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return new Dictionary<string, ConversationFieldState>(StringComparer.OrdinalIgnoreCase);
        }

        try
        {
            var loaded = JsonSerializer.Deserialize<Dictionary<string, ConversationFieldState>>(json, Options);
            return loaded is null
                ? new Dictionary<string, ConversationFieldState>(StringComparer.OrdinalIgnoreCase)
                : new Dictionary<string, ConversationFieldState>(loaded, StringComparer.OrdinalIgnoreCase);
        }
        catch (JsonException)
        {
            return new Dictionary<string, ConversationFieldState>(StringComparer.OrdinalIgnoreCase);
        }
    }

    public static string Save(IReadOnlyDictionary<string, ConversationFieldState> states) =>
        JsonSerializer.Serialize(states, Options);

    public static void EnsureAll(WorkflowType workflow, Dictionary<string, ConversationFieldState> states)
    {
        foreach (var field in ConversationFieldCatalog.For(workflow))
        {
            if (!states.ContainsKey(field.Path))
            {
                states[field.Path] = new ConversationFieldState { Status = "missing" };
            }
        }
    }
}

/// <summary>
/// Incremental merge rules for conversational extraction. It is deliberately conservative:
/// existing values win, confirmed values cannot be overwritten without an explicit correction,
/// and contradictions are surfaced instead of silently resolved.
/// </summary>
public static class ConversationMerger
{
    public static IReadOnlyList<string> ApplyExtraction(WorkflowType workflow,
        Dictionary<string, ConversationFieldState> states,
        IReadOnlyDictionary<string, StructuredFieldDto> extraction,
        string sourceText, bool correction, List<string> warnings)
    {
        var updated = new List<string>();

        foreach (var field in ConversationFieldCatalog.For(workflow))
        {
            if (!extraction.TryGetValue(field.Path, out var extracted) || extracted.Value is null)
            {
                continue;
            }

            if (extracted.Value is JsonArray emptyArray && emptyArray.Count == 0)
            {
                continue;
            }

            if (!ConversationFieldCatalog.TryNormalize(field, extracted.Value, out var normalized, out var error))
            {
                warnings.Add(error ?? $"Could not use the extracted value for {field.Label}.");
                var invalid = states[field.Path];
                if (invalid.Value is null)
                {
                    invalid.Status = "uncertain";
                    invalid.Source = error;
                    invalid.ConflictMessage = error;
                    invalid.UpdatedAtUtc = DateTime.UtcNow;
                    updated.Add(field.Path);
                }

                continue;
            }

            if (normalized is null)
            {
                continue;
            }

            var state = states[field.Path];
            if (IsEmpty(state.Value))
            {
                state.Value = normalized.DeepClone();
                state.Status = WireStatus(extracted.Status);
                state.Source = string.IsNullOrWhiteSpace(extracted.Source) ? sourceText.Trim() : extracted.Source;
                state.Confidence = extracted.Confidence;
                state.ConflictMessage = null;
                state.UpdatedAtUtc = DateTime.UtcNow;
                updated.Add(field.Path);
                continue;
            }

            if (state.Value.DeepEquals(normalized))
            {
                if (state.Status == "missing")
                {
                    state.Status = WireStatus(extracted.Status);
                }

                state.Source ??= extracted.Source;
                state.Confidence ??= extracted.Confidence;
                continue;
            }

            if (field.Kind is ConversationFieldKind.StringArray or ConversationFieldKind.MedicationArray)
            {
                if (MergeArray(field, state, normalized, correction, warnings))
                {
                    state.UpdatedAtUtc = DateTime.UtcNow;
                    updated.Add(field.Path);
                }

                continue;
            }

            if (correction || state.Status == "uncertain")
            {
                state.Value = normalized.DeepClone();
                state.Status = correction ? "user_confirmed" : WireStatus(extracted.Status);
                state.Source = string.IsNullOrWhiteSpace(extracted.Source) ? sourceText.Trim() : extracted.Source;
                state.Confidence = extracted.Confidence;
                state.ConflictMessage = null;
                state.UpdatedAtUtc = DateTime.UtcNow;
                updated.Add(field.Path);
                continue;
            }

            // Keep the existing value. A later turn (or a manual edit) must resolve the conflict.
            state.Status = "conflict";
            state.ConflictMessage =
                $"Previously recorded {ConversationFieldCatalog.AsString(state.Value)} but the new text says {ConversationFieldCatalog.AsString(normalized)}.";
            state.Source = string.IsNullOrWhiteSpace(extracted.Source) ? sourceText.Trim() : extracted.Source;
            state.UpdatedAtUtc = DateTime.UtcNow;
            updated.Add(field.Path);
            warnings.Add($"{field.Label} has conflicting values. It was not overwritten.");
        }

        return updated.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
    }

    public static bool TryApplyDirectAnswer(WorkflowType workflow, Dictionary<string, ConversationFieldState> states,
        string? pendingPath, string input, bool correction)
    {
        if (string.IsNullOrWhiteSpace(pendingPath))
        {
            return false;
        }

        var medicationGap = Regex.Match(pendingPath,
            @"^medications\[(\d+)\]\.(dose|frequency|action)$", RegexOptions.IgnoreCase);
        if (medicationGap.Success)
        {
            return TryApplyMedicationAnswer(states, medicationGap, input, correction);
        }

        var field = ConversationFieldCatalog.Find(workflow, pendingPath);
        if (field is null || !TryParseAnswer(field, input, out var value))
        {
            return false;
        }

        if (!ConversationFieldCatalog.TryNormalize(field, value, out var normalized, out _) || normalized is null)
        {
            return false;
        }

        var state = states[field.Path];
        state.Value = normalized.DeepClone();
        state.Status = correction || state.Status is "conflict" or "uncertain" ? "user_confirmed" : "extracted";
        state.Source = input.Trim();
        state.Confidence = null;
        state.ConflictMessage = null;
        state.UpdatedAtUtc = DateTime.UtcNow;
        return true;
    }

    private static bool TryApplyMedicationAnswer(Dictionary<string, ConversationFieldState> states, Match match,
        string input, bool correction)
    {
        if (!states.TryGetValue("medications", out var state) || state.Value is not JsonArray array)
        {
            return false;
        }

        var index = int.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture);
        if (index < 0 || index >= array.Count || array[index] is not JsonObject medication)
        {
            return false;
        }

        var key = match.Groups[2].Value.ToLowerInvariant();
        var text = input.Trim();
        if (text.Length == 0 || text.Length > 200 || text.Contains('?'))
        {
            return false;
        }

        if (key == "action")
        {
            var action = text.ToLowerInvariant() switch
            {
                "start" or "starting" or "initiate" or "begin" => "start",
                "continue" or "continuing" or "ongoing" or "same" => "continue",
                "stop" or "stopping" or "discontinue" or "cease" => "stop",
                _ => null
            };
            if (action is null)
            {
                return false;
            }

            medication["action"] = action;
        }
        else
        {
            medication[key] = text;
        }

        state.Status = correction || state.Status is "conflict" or "uncertain" ? "user_confirmed" : "extracted";
        state.Source = "Answered directly in the conversation.";
        state.Confidence = null;
        state.ConflictMessage = null;
        state.UpdatedAtUtc = DateTime.UtcNow;
        return true;
    }

    public static IReadOnlyList<string> ApplyOverrides(WorkflowType workflow,
        Dictionary<string, ConversationFieldState> states,
        IReadOnlyDictionary<string, string?> overrides,
        List<string> warnings)
    {
        var updated = new List<string>();
        if (overrides.Count == 0)
        {
            return updated;
        }

        foreach (var pair in overrides)
        {
            var field = ConversationFieldCatalog.Find(workflow, pair.Key);
            if (field is null)
            {
                warnings.Add($"Unknown field '{pair.Key}' was ignored.");
                continue;
            }

            if (string.IsNullOrWhiteSpace(pair.Value))
            {
                var cleared = states[field.Path];
                cleared.Value = null;
                cleared.Status = "missing";
                cleared.Source = "Cleared manually by the user.";
                cleared.Confidence = null;
                cleared.ConflictMessage = null;
                cleared.UpdatedAtUtc = DateTime.UtcNow;
                updated.Add(field.Path);
                continue;
            }

            if (!ConversationFieldCatalog.TryNormalize(field, JsonValue.Create(pair.Value), out var normalized,
                    out var error) || normalized is null)
            {
                throw new Platform.Shared.Primitives.BusinessRuleException("invalid_field_value",
                    error ?? $"The value for {field.Label} is not valid.");
            }

            var state = states[field.Path];
            state.Value = normalized.DeepClone();
            state.Status = "user_confirmed";
            state.Source = "Edited manually by the user.";
            state.Confidence = null;
            state.ConflictMessage = null;
            state.UpdatedAtUtc = DateTime.UtcNow;
            updated.Add(field.Path);
        }

        return updated.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
    }

    public static JsonObject BuildData(WorkflowType workflow,
        IReadOnlyDictionary<string, ConversationFieldState> states)
    {
        var root = new JsonObject();
        foreach (var field in ConversationFieldCatalog.For(workflow))
        {
            if (!states.TryGetValue(field.Path, out var state) || IsEmpty(state.Value))
            {
                continue;
            }

            SetPath(root, field.Path, state.Value!.DeepClone());
        }

        return root;
    }

    public static IReadOnlyDictionary<string, StructuredFieldDto> BuildPanel(WorkflowType workflow,
        IReadOnlyDictionary<string, ConversationFieldState> states)
    {
        var panel = new Dictionary<string, StructuredFieldDto>(StringComparer.OrdinalIgnoreCase);
        foreach (var field in ConversationFieldCatalog.For(workflow))
        {
            var state = states.TryGetValue(field.Path, out var s) ? s : new ConversationFieldState();
            var hasValue = !IsEmpty(state.Value);
            panel[field.Path] = new StructuredFieldDto(
                hasValue ? state.Value!.DeepClone() : null,
                hasValue ? WireStatus(state.Status) : "missing",
                hasValue ? state.Source : null,
                hasValue ? state.Confidence : null);
        }

        return panel;
    }

    public static IReadOnlyList<ConversationFieldDto> BuildFields(WorkflowType workflow,
        IReadOnlyDictionary<string, ConversationFieldState> states) =>
        ConversationFieldCatalog.For(workflow).Select(field =>
        {
            var state = states.TryGetValue(field.Path, out var s) ? s : new ConversationFieldState();
            var hasValue = !IsEmpty(state.Value);
            return new ConversationFieldDto(field.Path, field.Label,
                hasValue ? state.Value!.DeepClone() : null, hasValue ? WireStatus(state.Status) : "missing",
                hasValue ? state.Source : null, hasValue ? state.Confidence : null, field.Required);
        }).ToList();

    public static bool IsComplete(WorkflowType workflow, IReadOnlyDictionary<string, ConversationFieldState> states) =>
        ConversationFieldCatalog.RequiredPaths(workflow).All(path =>
        {
            if (!states.TryGetValue(path, out var state) || IsEmpty(state.Value))
            {
                return false;
            }

            return state.Status is "extracted" or "user_confirmed";
        }) && MedicationGaps(states).Count == 0;

    public static string BuildSummary(WorkflowType workflow,
        IReadOnlyDictionary<string, ConversationFieldState> states)
    {
        string Value(string path) =>
            states.TryGetValue(path, out var state) && !IsEmpty(state.Value)
                ? ConversationFieldCatalog.AsString(state.Value) ?? string.Empty
                : string.Empty;

        var parts = new List<string>();
        if (workflow == WorkflowType.Clinical)
        {
            var demographics = new[]
            {
                Value("patient_name"), Value("age"), Value("sex")
            }.Where(v => !string.IsNullOrWhiteSpace(v)).ToList();
            if (demographics.Count > 0)
            {
                parts.Add($"Patient: {string.Join(", ", demographics)}.");
            }

            if (!string.IsNullOrWhiteSpace(Value("chief_complaint")))
            {
                var duration = Value("duration");
                parts.Add(string.IsNullOrWhiteSpace(duration)
                    ? $"Chief complaint: {Value("chief_complaint")}."
                    : $"Chief complaint: {Value("chief_complaint")} for {duration}.");
            }

            var systolic = Value("vitals.bp_systolic");
            var diastolic = Value("vitals.bp_diastolic");
            if (!string.IsNullOrWhiteSpace(systolic) && !string.IsNullOrWhiteSpace(diastolic))
            {
                parts.Add($"Blood pressure: {systolic}/{diastolic} mmHg.");
            }

            if (!string.IsNullOrWhiteSpace(Value("diagnosis")))
            {
                parts.Add($"Diagnosis: {Value("diagnosis")}.");
            }

            if (states.TryGetValue("medications", out var meds) && meds.Value is JsonArray medications &&
                medications.Count > 0)
            {
                parts.Add($"{medications.Count} medication(s) recorded.");
            }

            if (!string.IsNullOrWhiteSpace(Value("follow_up_date")))
            {
                parts.Add($"Follow-up: {Value("follow_up_date")}.");
            }
        }
        else
        {
            if (!string.IsNullOrWhiteSpace(Value("customer_name")))
            {
                var company = Value("company");
                parts.Add(string.IsNullOrWhiteSpace(company)
                    ? $"Customer: {Value("customer_name")}."
                    : $"Customer: {Value("customer_name")} ({company}).");
            }

            if (!string.IsNullOrWhiteSpace(Value("origin_city")) ||
                !string.IsNullOrWhiteSpace(Value("destination_city")))
            {
                parts.Add(
                    $"Route: {Value("origin_city")} {Value("origin_pincode")} to {Value("destination_city")} {Value("destination_pincode")}.".Replace("  ", " "));
            }

            if (!string.IsNullOrWhiteSpace(Value("commodity")))
            {
                var count = Value("package_count");
                var weight = Value("weight_kg");
                parts.Add($"Cargo: {count} package(s) of {Value("commodity")}, {weight} kg.");
            }

            if (!string.IsNullOrWhiteSpace(Value("pickup_date")))
            {
                parts.Add($"Pickup: {Value("pickup_date")}.");
            }

            if (states.TryGetValue("hazardous", out var hazardous) && !IsEmpty(hazardous.Value))
            {
                parts.Add($"Hazardous: {Value("hazardous")}.");
            }
        }

        var missing = MissingRequired(workflow, states);
        if (missing.Count > 0)
        {
            parts.Add($"Still needed: {string.Join(", ", missing.Select(p =>
                ConversationFieldCatalog.Find(workflow, p) is null
                    ? MedicationGapLabel(states, p)
                    : ConversationFieldCatalog.Label(workflow, p)))}.");
        }

        return string.Join(" ", parts).Trim();
    }

    public static IReadOnlyList<string> MissingRequired(WorkflowType workflow,
        IReadOnlyDictionary<string, ConversationFieldState> states) =>
        ConversationFieldCatalog.RequiredPaths(workflow).Where(path =>
                !states.TryGetValue(path, out var state) || IsEmpty(state.Value))
            .Concat(MedicationGaps(states))
            .ToList();

    /// <summary>
    /// A medication is only usable once its dose, frequency and action are all known. These gaps are
    /// treated like missing required fields so a partially documented medication can never be saved.
    /// </summary>
    public static IReadOnlyList<string> MedicationGaps(
        IReadOnlyDictionary<string, ConversationFieldState> states)
    {
        if (!states.TryGetValue("medications", out var state) || state.Value is not JsonArray medications)
        {
            return Array.Empty<string>();
        }

        var gaps = new List<string>();
        for (var index = 0; index < medications.Count; index++)
        {
            if (medications[index] is not JsonObject medication)
            {
                continue;
            }

            foreach (var key in new[] { "dose", "frequency", "action" })
            {
                if (string.IsNullOrWhiteSpace(ConversationFieldCatalog.AsString(medication[key])))
                {
                    gaps.Add($"medications[{index}].{key}");
                }
            }
        }

        return gaps;
    }

    public static string MedicationGapLabel(IReadOnlyDictionary<string, ConversationFieldState> states,
        string path)
    {
        var match = Regex.Match(path, @"^medications\[(\d+)\]\.(dose|frequency|action)$");
        if (!match.Success)
        {
            return path;
        }

        return $"{match.Groups[2].Value} for {MedicationName(states, match.Groups[1].Value)}";
    }

    private static string? MedicationGapQuestion(IReadOnlyDictionary<string, ConversationFieldState> states,
        string path)
    {
        var match = Regex.Match(path, @"^medications\[(\d+)\]\.(dose|frequency|action)$");
        if (!match.Success)
        {
            return null;
        }

        var name = MedicationName(states, match.Groups[1].Value);
        return match.Groups[2].Value switch
        {
            "dose" => $"What dose of {name} should be recorded?",
            "frequency" => $"How often is {name} given?",
            "action" => $"Should {name} be started, continued, or stopped?",
            _ => null
        };
    }

    private static string MedicationName(IReadOnlyDictionary<string, ConversationFieldState> states, string index)
    {
        if (states.TryGetValue("medications", out var state) && state.Value is JsonArray medications &&
            int.TryParse(index, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed) &&
            parsed >= 0 && parsed < medications.Count && medications[parsed] is JsonObject medication)
        {
            var name = ConversationFieldCatalog.AsString(medication["name"]);
            if (!string.IsNullOrWhiteSpace(name))
            {
                return name.Trim();
            }
        }

        var ordinal = int.TryParse(index, NumberStyles.Integer, CultureInfo.InvariantCulture, out var n) ? n + 1 : 1;
        return $"medication #{ordinal}";
    }

    public static IReadOnlyList<string> UnresolvedRequired(WorkflowType workflow,
        IReadOnlyDictionary<string, ConversationFieldState> states) =>
        ConversationFieldCatalog.RequiredPaths(workflow).Where(path =>
        {
            if (!states.TryGetValue(path, out var state) || IsEmpty(state.Value))
            {
                return true;
            }

            return state.Status is "uncertain" or "conflict";
        }).Concat(MedicationGaps(states)).ToList();

    public static string? NextQuestion(WorkflowType workflow,
        IReadOnlyDictionary<string, ConversationFieldState> states)
    {
        var required = ConversationFieldCatalog.RequiredPaths(workflow);

        // Conflicts first: contradictory information must never be resolved silently, even for
        // an optional field.
        foreach (var field in ConversationFieldCatalog.For(workflow))
        {
            if (states.TryGetValue(field.Path, out var state) && state.Status == "conflict")
            {
                return state.ConflictMessage is null
                    ? $"I have conflicting information for {field.Label}. {field.Question}"
                    : $"{state.ConflictMessage} Which value is correct?";
            }
        }

        foreach (var path in required)
        {
            if (!states.TryGetValue(path, out var state) || IsEmpty(state.Value))
            {
                return ConversationFieldCatalog.Question(workflow, path);
            }

            if (state.Status == "uncertain")
            {
                return $"I could not verify the {ConversationFieldCatalog.Label(workflow, path)}. " +
                       ConversationFieldCatalog.Question(workflow, path);
            }
        }

        foreach (var gap in MedicationGaps(states))
        {
            var question = MedicationGapQuestion(states, gap);
            if (question is not null)
            {
                return question;
            }
        }

        return null;
    }

    public static string? NextPendingPath(WorkflowType workflow,
        IReadOnlyDictionary<string, ConversationFieldState> states)
    {
        foreach (var field in ConversationFieldCatalog.For(workflow))
        {
            if (states.TryGetValue(field.Path, out var state) && state.Status == "conflict")
            {
                return field.Path;
            }
        }

        foreach (var path in ConversationFieldCatalog.RequiredPaths(workflow))
        {
            if (!states.TryGetValue(path, out var state) || IsEmpty(state.Value))
            {
                return path;
            }

            if (state.Status == "uncertain")
            {
                return path;
            }
        }

        var medicationGap = MedicationGaps(states).FirstOrDefault();
        return medicationGap;
    }

    public static IReadOnlyList<string> UncertainFields(WorkflowType workflow,
        IReadOnlyDictionary<string, ConversationFieldState> states) =>
        ConversationFieldCatalog.For(workflow)
            .Where(f => states.TryGetValue(f.Path, out var s) && s.Status == "uncertain")
            .Select(f => f.Path)
            .ToList();

    public static IReadOnlyList<string> ConflictingFields(WorkflowType workflow,
        IReadOnlyDictionary<string, ConversationFieldState> states) =>
        ConversationFieldCatalog.For(workflow)
            .Where(f => states.TryGetValue(f.Path, out var s) && s.Status == "conflict")
            .Select(f => f.Path)
            .ToList();

    public static void ConfirmAll(WorkflowType workflow, Dictionary<string, ConversationFieldState> states)
    {
        foreach (var path in ConversationFieldCatalog.RequiredPaths(workflow))
        {
            if (!states.TryGetValue(path, out var state) || IsEmpty(state.Value))
            {
                continue;
            }

            state.Status = "user_confirmed";
            state.Source = "Confirmed by the user in the conversation.";
            state.ConflictMessage = null;
            state.UpdatedAtUtc = DateTime.UtcNow;
        }
    }

    public static bool IsAffirmative(string input) =>
        Regex.IsMatch(input.Trim(), @"^(yes|y|confirm|confirmed|correct|looks good|ok|okay|proceed|save|submit)\b",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    public static bool IsNegative(string input) =>
        Regex.IsMatch(input.Trim(), @"^(no|n|cancel|stop|don't|do not)\b",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    public static bool IsCorrection(string input) =>
        Regex.IsMatch(input,
            @"\b(actually|correction|correct it|change|update|instead|wrong|not correct|replace|make it|no[, ])\b",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    private static bool MergeArray(ConversationFieldDefinition field, ConversationFieldState state,
        JsonNode incoming, bool correction, List<string> warnings)
    {
        if (state.Value is not JsonArray existing || incoming is not JsonArray incomingArray)
        {
            state.Value = incoming.DeepClone();
            state.Status = correction ? "user_confirmed" : "extracted";
            state.Source = "Updated by the user.";
            state.ConflictMessage = null;
            return true;
        }

        var changed = false;
        if (field.Kind == ConversationFieldKind.StringArray)
        {
            var seen = existing.Select(ConversationFieldCatalog.AsString)
                .Where(v => !string.IsNullOrWhiteSpace(v))
                .ToHashSet(StringComparer.OrdinalIgnoreCase);
            foreach (var item in incomingArray)
            {
                var text = ConversationFieldCatalog.AsString(item)?.Trim();
                if (!string.IsNullOrWhiteSpace(text) && seen.Add(text))
                {
                    existing.Add(text);
                    changed = true;
                }
            }
        }
        else
        {
            var byName = existing.OfType<JsonObject>()
                .Where(m => !string.IsNullOrWhiteSpace(ConversationFieldCatalog.AsString(m["name"])))
                .ToDictionary(m => ConversationFieldCatalog.AsString(m["name"])!.Trim(), m => m,
                    StringComparer.OrdinalIgnoreCase);

            foreach (var item in incomingArray.OfType<JsonObject>())
            {
                var name = ConversationFieldCatalog.AsString(item["name"])?.Trim();
                if (string.IsNullOrWhiteSpace(name))
                {
                    continue;
                }

                if (!byName.TryGetValue(name, out var target))
                {
                    if (item.DeepClone() is not JsonObject clone)
                    {
                        continue;
                    }

                    existing.Add(clone);
                    byName[name] = clone;
                    changed = true;
                    continue;
                }

                foreach (var key in new[] { "dose", "frequency", "action" })
                {
                    var incomingValue = ConversationFieldCatalog.AsString(item[key]);
                    var existingValue = ConversationFieldCatalog.AsString(target[key]);
                    if (string.IsNullOrWhiteSpace(incomingValue))
                    {
                        continue;
                    }

                    if (string.IsNullOrWhiteSpace(existingValue))
                    {
                        target[key] = incomingValue;
                        changed = true;
                    }
                    else if (!existingValue.Equals(incomingValue, StringComparison.OrdinalIgnoreCase))
                    {
                        if (correction)
                        {
                            target[key] = incomingValue;
                            changed = true;
                        }
                        else
                        {
                            state.Status = "conflict";
                            state.ConflictMessage =
                                $"Medication '{name}' has conflicting {key} values. Confirm the intended value.";
                            warnings.Add(state.ConflictMessage);
                        }
                    }
                }
            }
        }

        if (changed && state.Status != "conflict")
        {
            state.Status = correction ? "user_confirmed" : "extracted";
            state.Source = "Merged from the conversation.";
        }

        return changed;
    }

    private static bool TryParseAnswer(ConversationFieldDefinition field, string input, out JsonNode? value)
    {
        value = null;
        var text = input.Trim();
        if (string.IsNullOrWhiteSpace(text))
        {
            return false;
        }

        switch (field.Kind)
        {
            case ConversationFieldKind.Integer:
            case ConversationFieldKind.Decimal:
            {
                var match = Regex.Match(text, @"-?\d+(?:\.\d+)?");
                if (!match.Success)
                {
                    return false;
                }

                value = JsonValue.Create(match.Value);
                return true;
            }
            case ConversationFieldKind.Boolean:
                if (Regex.IsMatch(text, @"^(yes|y|true|hazardous)\b", RegexOptions.IgnoreCase))
                {
                    value = JsonValue.Create(true);
                    return true;
                }

                if (Regex.IsMatch(text, @"^(no|n|false|non[- ]?hazardous|not hazardous)\b",
                        RegexOptions.IgnoreCase))
                {
                    value = JsonValue.Create(false);
                    return true;
                }

                return false;
            case ConversationFieldKind.Date:
                if (!ConversationDateParser.TryParse(text, out var date))
                {
                    return false;
                }

                value = JsonValue.Create(date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
                return true;
            case ConversationFieldKind.Enum:
            case ConversationFieldKind.StringArray:
            case ConversationFieldKind.MedicationArray:
            case ConversationFieldKind.Object:
                return false;
            default:
                if (text.Length > 60 || Regex.IsMatch(text, @"[?]") ||
                    Regex.IsMatch(text, @"^(yes|no|confirm|cancel|ok|okay|correct)$", RegexOptions.IgnoreCase))
                {
                    return false;
                }

                text = StripAnswerPrefix(field.Path, text);
                if (text.Length == 0)
                {
                    return false;
                }

                value = JsonValue.Create(text);
                return true;
        }
    }

    private static string StripAnswerPrefix(string path, string text)
    {
        var patterns = path switch
        {
            "patient_name" => new[]
            {
                @"^(?:the\s+)?patient(?:'s)?\s+name\s+(?:is|:)\s*",
                @"^(?:my|his|her|their)\s+name\s+(?:is|:)\s*",
                @"^(?:it(?:'s| is)|name is|this is)\s+"
            },
            "chief_complaint" => new[]
            {
                @"^(?:the\s+)?(?:chief\s+)?complaint\s+(?:is|:)\s*",
                @"^(?:he|she|they|the patient)\s+(?:has|have|is complaining of|complains of)\s+"
            },
            "duration" => new[] { @"^(?:for|since|lasting)\s+" },
            "company" => new[] { @"^(?:the\s+)?company\s+(?:is|:)\s*", @"^(?:it(?:'s| is))\s+" },
            "origin_city" => new[] { @"^(?:from|pickup from|origin(?: city)? is)\s+" },
            "destination_city" => new[] { @"^(?:to|deliver to|destination(?: city)? is)\s+" },
            "commodity" => new[] { @"^(?:the\s+)?commodity\s+(?:is|:)\s*", @"^(?:it(?:'s| is))\s+" },
            _ => Array.Empty<string>()
        };

        foreach (var pattern in patterns)
        {
            var stripped = Regex.Replace(text, pattern, string.Empty,
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant).Trim();
            if (stripped.Length > 0)
            {
                text = stripped;
            }
        }

        return text.Trim();
    }

    private static void SetPath(JsonObject root, string path, JsonNode? value)
    {
        var parts = path.Split('.');
        var current = root;
        for (var i = 0; i < parts.Length - 1; i++)
        {
            if (current[parts[i]] is not JsonObject child)
            {
                child = new JsonObject();
                current[parts[i]] = child;
            }

            current = child;
        }

        current[parts[^1]] = value;
    }

    private static string WireStatus(string status) => status.Trim().ToLowerInvariant() switch
    {
        "user_confirmed" => "user_confirmed",
        "conflict" => "conflict",
        "uncertain" => "uncertain",
        "extracted" => "extracted",
        _ => "missing"
    };

    private static bool IsEmpty(JsonNode? node)
    {
        if (node is null)
        {
            return true;
        }

        if (node is JsonArray array)
        {
            return array.Count == 0;
        }

        var text = ConversationFieldCatalog.AsString(node);
        return string.IsNullOrWhiteSpace(text);
    }
}
