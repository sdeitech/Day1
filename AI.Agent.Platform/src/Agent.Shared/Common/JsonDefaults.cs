using System.Text.Json;
using System.Text.Json.Serialization;

namespace Agent.Shared.Common;

public static class JsonDefaults
{
    /// <summary>camelCase, enums as strings – the wire format used by the API and stored UI payloads.</summary>
    public static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() },
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };
}
