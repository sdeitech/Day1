using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Backend.Models;

namespace Backend.Services;

/// <summary>
/// Small / local LLMs often return "false" instead of false, "12 tons" instead of 12, "N/A" for unknown values,
/// a string where a list is expected, etc. These converters coerce such output instead of failing the whole extraction.
/// </summary>
public static class LenientJson
{
    public static readonly JsonSerializerOptions Options = Build();

    static JsonSerializerOptions Build()
    {
        var o = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
        o.Converters.Add(new LenientStringConverter());
        o.Converters.Add(new LenientBoolConverter());
        o.Converters.Add(new LenientIntConverter());
        o.Converters.Add(new LenientDoubleConverter());
        o.Converters.Add(new LenientStringListConverter());
        o.Converters.Add(new LenientMedicationListConverter());
        o.Converters.Add(new LenientVitalsConverter());
        return o;
    }

    static readonly HashSet<string> Placeholders = new(StringComparer.OrdinalIgnoreCase)
        { "", "null", "none", "n/a", "na", "nil", "unknown", "not mentioned", "not specified", "not provided", "not stated", "unspecified", "-", "undefined" };

    internal static bool IsPlaceholder(string? s) => s == null || Placeholders.Contains(s.Trim());

    /// <summary>Reads any JSON value as display text (null for placeholders / null).</summary>
    internal static string? AsText(JsonElement e) => e.ValueKind switch
    {
        JsonValueKind.String => IsPlaceholder(e.GetString()) ? null : e.GetString()!.Trim(),
        JsonValueKind.Number => e.GetRawText(),
        JsonValueKind.True => "true",
        JsonValueKind.False => "false",
        JsonValueKind.Array => NullIfEmpty(string.Join(", ", e.EnumerateArray().Select(AsText).Where(x => x != null))),
        JsonValueKind.Object => NullIfEmpty(string.Join(", ", e.EnumerateObject().Select(p => AsText(p.Value)).Where(x => x != null))),
        _ => null,
    };

    static string? NullIfEmpty(string s) => s.Length == 0 ? null : s;

    internal static double? FirstNumber(string? s)
    {
        if (s == null) return null;
        var m = Regex.Match(s, @"-?\d[\d,]*(?:\.\d+)?");
        return m.Success && double.TryParse(m.Value.Replace(",", ""), System.Globalization.CultureInfo.InvariantCulture, out var d) ? d : null;
    }

    sealed class LenientStringConverter : JsonConverter<string>
    {
        public override string? Read(ref Utf8JsonReader r, Type t, JsonSerializerOptions o) => AsText(JsonElement.ParseValue(ref r));
        public override void Write(Utf8JsonWriter w, string v, JsonSerializerOptions o) => w.WriteStringValue(v);
    }

    sealed class LenientBoolConverter : JsonConverter<bool?>
    {
        public override bool? Read(ref Utf8JsonReader r, Type t, JsonSerializerOptions o)
        {
            var e = JsonElement.ParseValue(ref r);
            switch (e.ValueKind)
            {
                case JsonValueKind.True: return true;
                case JsonValueKind.False: return false;
                case JsonValueKind.Number: return e.GetDouble() != 0;
                case JsonValueKind.String:
                    var s = e.GetString()!.Trim().ToLowerInvariant();
                    if (Regex.IsMatch(s, @"^(true|yes|y|required|needed|1)\b")) return true;
                    if (Regex.IsMatch(s, @"^(false|no|n|not|none|0)\b")) return false;
                    return null;
                default: return null;
            }
        }
        public override void Write(Utf8JsonWriter w, bool? v, JsonSerializerOptions o) { if (v is bool b) w.WriteBooleanValue(b); else w.WriteNullValue(); }
    }

    sealed class LenientIntConverter : JsonConverter<int?>
    {
        public override int? Read(ref Utf8JsonReader r, Type t, JsonSerializerOptions o)
        {
            var e = JsonElement.ParseValue(ref r);
            var d = e.ValueKind == JsonValueKind.Number ? e.GetDouble() : FirstNumber(AsText(e));
            return d is double x && x is >= int.MinValue and <= int.MaxValue ? (int)Math.Round(x) : null;
        }
        public override void Write(Utf8JsonWriter w, int? v, JsonSerializerOptions o) { if (v is int i) w.WriteNumberValue(i); else w.WriteNullValue(); }
    }

    sealed class LenientDoubleConverter : JsonConverter<double?>
    {
        public override double? Read(ref Utf8JsonReader r, Type t, JsonSerializerOptions o)
        {
            var e = JsonElement.ParseValue(ref r);
            return e.ValueKind == JsonValueKind.Number ? e.GetDouble() : FirstNumber(AsText(e));
        }
        public override void Write(Utf8JsonWriter w, double? v, JsonSerializerOptions o) { if (v is double d) w.WriteNumberValue(d); else w.WriteNullValue(); }
    }

    sealed class LenientStringListConverter : JsonConverter<List<string>>
    {
        public override List<string> Read(ref Utf8JsonReader r, Type t, JsonSerializerOptions o)
        {
            var e = JsonElement.ParseValue(ref r);
            if (e.ValueKind == JsonValueKind.Array)
                return e.EnumerateArray().Select(AsText).Where(x => !string.IsNullOrWhiteSpace(x)).Select(x => x!).ToList();
            var s = AsText(e);
            return s == null ? new() : s.Split(new[] { ',', ';' }, StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).ToList();
        }
        public override void Write(Utf8JsonWriter w, List<string> v, JsonSerializerOptions o) => JsonSerializer.Serialize(w, v.ToArray());
    }

    sealed class LenientMedicationListConverter : JsonConverter<List<Medication>>
    {
        public override List<Medication> Read(ref Utf8JsonReader r, Type t, JsonSerializerOptions o)
        {
            var e = JsonElement.ParseValue(ref r);
            var list = new List<Medication>();
            if (e.ValueKind != JsonValueKind.Array) return list;
            foreach (var item in e.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.Object))
            {
                var m = JsonSerializer.Deserialize<Medication>(item.GetRawText(), o);
                if (m != null && !string.IsNullOrWhiteSpace(m.Name)) list.Add(m);
            }
            return list;
        }
        public override void Write(Utf8JsonWriter w, List<Medication> v, JsonSerializerOptions o) => JsonSerializer.Serialize(w, v.ToArray(), o);
    }

    sealed class LenientVitalsConverter : JsonConverter<Vitals>
    {
        public override Vitals Read(ref Utf8JsonReader r, Type t, JsonSerializerOptions o)
        {
            var e = JsonElement.ParseValue(ref r);
            var v = new Vitals();
            if (e.ValueKind == JsonValueKind.Object)
            {
                foreach (var p in e.EnumerateObject())
                {
                    var n = FirstNumber(AsText(p.Value));
                    if (n is null) continue;
                    if (p.Name.Contains("systolic", StringComparison.OrdinalIgnoreCase)) v.BpSystolic = (int)n;
                    else if (p.Name.Contains("diastolic", StringComparison.OrdinalIgnoreCase)) v.BpDiastolic = (int)n;
                }
            }
            else if (AsText(e) is string s && Regex.Match(s, @"(\d{2,3})\s*[/\\]\s*(\d{2,3})") is { Success: true } m)
            {
                v.BpSystolic = int.Parse(m.Groups[1].Value); v.BpDiastolic = int.Parse(m.Groups[2].Value);
            }
            return v;
        }
        public override void Write(Utf8JsonWriter w, Vitals v, JsonSerializerOptions o) { w.WriteStartObject(); w.WriteNumber("bp_systolic", v.BpSystolic ?? 0); w.WriteNumber("bp_diastolic", v.BpDiastolic ?? 0); w.WriteEndObject(); }
    }
}
