using System.Collections.Concurrent;
using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Schema;
using System.Text.Json.Serialization;
using System.Text.Json.Serialization.Metadata;

namespace Agent.Application.Tools;

/// <summary>
/// Generates provider-compatible JSON Schemas for tool argument classes. The schema is a conservative
/// subset (object/string/integer/number/boolean/array/enum) so it works with OpenAI, Azure OpenAI,
/// Gemini, Groq and Ollama function calling.
/// </summary>
public static class ToolSchemaGenerator
{
    private static readonly ConcurrentDictionary<Type, JsonObject> Cache = new();

    public static readonly JsonSerializerOptions SerializerOptions = new(JsonSerializerDefaults.Web)
    {
        TypeInfoResolver = new DefaultJsonTypeInfoResolver(),
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) },
    };

    public static JsonObject For<T>() => For(typeof(T));

    public static JsonObject For(Type type) => (JsonObject)Cache.GetOrAdd(type, Build).DeepClone();

    private static JsonObject Build(Type type)
    {
        var exporterOptions = new JsonSchemaExporterOptions
        {
            TreatNullObliviousAsNonNullable = true,
            TransformSchemaNode = (ctx, node) =>
            {
                if (node is not JsonObject obj) return node;
                var description = ctx.PropertyInfo?.AttributeProvider?
                    .GetCustomAttributes(typeof(DescriptionAttribute), true)
                    .OfType<DescriptionAttribute>().FirstOrDefault()?.Description;
                if (description is not null) obj["description"] = description;
                return obj;
            },
        };

        var schema = JsonSchemaExporter.GetJsonSchemaAsNode(SerializerOptions, type, exporterOptions) as JsonObject
                     ?? new JsonObject { ["type"] = "object" };
        Sanitize(schema);

        // Required = properties annotated with [Required] (explicit and predictable).
        var required = new JsonArray();
        foreach (var prop in type.GetProperties(BindingFlags.Public | BindingFlags.Instance))
        {
            if (prop.GetCustomAttribute<RequiredAttribute>() is not null)
                required.Add(JsonNamingPolicy.CamelCase.ConvertName(prop.Name));
        }
        schema.Remove("required");
        if (required.Count > 0) schema["required"] = required;
        schema["type"] = "object";
        schema["properties"] ??= new JsonObject();
        schema["additionalProperties"] = false;
        return schema;
    }

    /// <summary>Removes constructs some providers reject (type unions with null, $schema, $ref, defaults).</summary>
    private static void Sanitize(JsonNode? node)
    {
        switch (node)
        {
            case JsonObject obj:
                obj.Remove("$schema");
                obj.Remove("default");
                if (obj["type"] is JsonArray types)
                {
                    var nonNull = types.Select(t => t?.GetValue<string>()).Where(t => t is not null && t != "null").ToList();
                    obj["type"] = nonNull.Count > 0 ? nonNull[0] : "string";
                }
                if (obj["enum"] is JsonArray enumValues)
                {
                    var cleaned = new JsonArray(enumValues.Where(v => v is not null).Select(v => (JsonNode?)v!.DeepClone()).ToArray());
                    obj["enum"] = cleaned;
                }
                foreach (var child in obj.Select(kv => kv.Value).ToList()) Sanitize(child);
                break;
            case JsonArray arr:
                foreach (var child in arr) Sanitize(child);
                break;
        }
    }
}
