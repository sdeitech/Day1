using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Platform.AI;

internal static class EmbeddedResources
{
    private static readonly Assembly Assembly = typeof(EmbeddedResources).Assembly;

    public static string Read(string suffix)
    {
        var name = Assembly.GetManifestResourceNames()
            .FirstOrDefault(n => n.EndsWith(suffix, StringComparison.OrdinalIgnoreCase))
            ?? throw new InvalidOperationException($"Embedded resource '{suffix}' was not found.");

        using var stream = Assembly.GetManifestResourceStream(name)
                           ?? throw new InvalidOperationException($"Embedded resource '{suffix}' could not be opened.");
        using var reader = new StreamReader(stream, Encoding.UTF8);
        return reader.ReadToEnd();
    }

    public static string Checksum(string content)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(content));
        return Convert.ToHexString(bytes).ToLowerInvariant();
    }

    public static string StripJsonComments(string json)
    {
        // Embedded resources are strict JSON; this keeps the loader resilient to a UTF-8 BOM.
        return json.TrimStart('\uFEFF');
    }

    public static JsonDocument ParseDocument(string json) =>
        JsonDocument.Parse(StripJsonComments(json));
}
