using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace ExtractionDemo;

/// <summary>
/// Reads/writes DateOnly as "yyyy-MM-dd".
/// Needed on .NET 8 because the newer System.Text.Json pulled in by Agent Framework
/// does not convert DateOnly from a JSON string by default.
/// Also used automatically for DateOnly? (nullable).
/// </summary>
public sealed class DateOnlyJsonConverter : JsonConverter<DateOnly>
{
    const string Format = "yyyy-MM-dd";

    public override DateOnly Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        var value = reader.GetString();
        if (DateOnly.TryParseExact(value, Format, CultureInfo.InvariantCulture, DateTimeStyles.None, out var date))
            return date;
        throw new JsonException($"Date '{value}' must be in yyyy-MM-dd format, e.g. 2026-12-14");
    }

    public override void Write(Utf8JsonWriter writer, DateOnly value, JsonSerializerOptions options) =>
        writer.WriteStringValue(value.ToString(Format, CultureInfo.InvariantCulture));
}
