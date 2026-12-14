using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace BookingAgent.Application.Common;

public interface IClock { DateTime UtcNow { get; } }

public sealed class SystemClock : IClock { public DateTime UtcNow => DateTime.UtcNow; }

public static class TimeZones
{
    public static TimeZoneInfo Find(string? id)
    {
        if (string.IsNullOrWhiteSpace(id)) return TimeZoneInfo.Utc;
        try { return TimeZoneInfo.FindSystemTimeZoneById(id); }
        catch (TimeZoneNotFoundException) { return TimeZoneInfo.Utc; }
        catch (InvalidTimeZoneException) { return TimeZoneInfo.Utc; }
    }

    /// <summary>Local wall-clock time in the zone to UTC; returns null for non-existent (DST gap) times.</summary>
    public static DateTime? ToUtc(DateOnly date, TimeOnly time, TimeZoneInfo tz)
    {
        var local = DateTime.SpecifyKind(date.ToDateTime(time), DateTimeKind.Unspecified);
        if (tz.IsInvalidTime(local)) return null;
        return TimeZoneInfo.ConvertTimeToUtc(local, tz);
    }

    public static DateTime ToLocal(DateTime utc, TimeZoneInfo tz) =>
        TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), tz);

    public static string Display(DateTime utc, TimeZoneInfo tz) =>
        ToLocal(utc, tz).ToString("ddd, dd MMM yyyy 'at' hh:mm tt", System.Globalization.CultureInfo.InvariantCulture);
}

public static class Refs
{
    private const string Alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    /// <summary>Human friendly, unguessable-enough reference like APT-7K3Q9XPM. Backed by a unique index.</summary>
    public static string New(string prefix)
    {
        Span<byte> bytes = stackalloc byte[8];
        RandomNumberGenerator.Fill(bytes);
        var sb = new StringBuilder(prefix).Append('-');
        foreach (var b in bytes) sb.Append(Alphabet[b % Alphabet.Length]);
        return sb.ToString();
    }

    public static string Hash(string value) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));
}

/// <summary>Masks e-mail addresses, phone numbers and long digit sequences before persisting chat text.</summary>
public static partial class PiiRedactor
{
    [GeneratedRegex(@"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")]
    private static partial Regex Email();

    [GeneratedRegex(@"\+?\d[\d\s().\-]{7,}\d")]
    private static partial Regex Phone();

    public static string Redact(string? text)
    {
        if (string.IsNullOrEmpty(text)) return string.Empty;
        var r = Email().Replace(text, "[email]");
        r = Phone().Replace(r, "[phone]");
        return r;
    }
}

public static class SpecialtyCatalog
{
    private static readonly Dictionary<string, string> Synonyms = new(StringComparer.OrdinalIgnoreCase)
    {
        ["dental"] = "DENTAL", ["dentist"] = "DENTAL", ["teeth"] = "DENTAL", ["tooth"] = "DENTAL", ["orthodontist"] = "DENTAL",
        ["cardiology"] = "CARDIOLOGY", ["cardiologist"] = "CARDIOLOGY", ["heart"] = "CARDIOLOGY",
        ["dermatology"] = "DERMATOLOGY", ["dermatologist"] = "DERMATOLOGY", ["skin"] = "DERMATOLOGY",
        ["general"] = "GENERAL", ["gp"] = "GENERAL", ["general physician"] = "GENERAL", ["family doctor"] = "GENERAL", ["physician"] = "GENERAL", ["general practitioner"] = "GENERAL",
        ["pediatrics"] = "PEDIATRICS", ["pediatrician"] = "PEDIATRICS", ["paediatrician"] = "PEDIATRICS", ["child"] = "PEDIATRICS",
        ["orthopedics"] = "ORTHOPEDICS", ["orthopedic"] = "ORTHOPEDICS", ["bones"] = "ORTHOPEDICS",
        ["eye"] = "OPHTHALMOLOGY", ["ophthalmology"] = "OPHTHALMOLOGY", ["ophthalmologist"] = "OPHTHALMOLOGY",
    };

    public static string? Normalize(string? input)
    {
        if (string.IsNullOrWhiteSpace(input)) return null;
        var t = input.Trim();
        if (Synonyms.TryGetValue(t, out var code)) return code;
        var upper = t.ToUpperInvariant().Replace(' ', '_');
        return Synonyms.Values.Contains(upper) ? upper : upper;
    }
}
