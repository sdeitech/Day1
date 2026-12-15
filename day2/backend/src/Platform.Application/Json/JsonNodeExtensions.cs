using System.Text.Json;
using System.Text.Json.Nodes;

namespace Platform.Application.Json;

/// <summary>
/// Compatibility helpers for .NET 7. <c>JsonNode.DeepClone</c> and <c>JsonNode.DeepEquals</c> were
/// only introduced in .NET 8, so the platform provides equivalent behaviour on its target runtime.
/// </summary>
public static class JsonNodeExtensions
{
    public static JsonNode? DeepClone(this JsonNode? node) =>
        node is null ? null : JsonNode.Parse(node.ToJsonString());

    public static bool DeepEquals(this JsonNode? node, JsonNode? other)
    {
        if (node is null || other is null)
        {
            return node is null && other is null;
        }

        using var left = JsonDocument.Parse(node.ToJsonString());
        using var right = JsonDocument.Parse(other.ToJsonString());
        return ElementEquals(left.RootElement, right.RootElement);
    }

    private static bool ElementEquals(JsonElement left, JsonElement right)
    {
        if (left.ValueKind != right.ValueKind)
        {
            return false;
        }

        switch (left.ValueKind)
        {
            case JsonValueKind.Object:
            {
                var leftProperties = left.EnumerateObject()
                    .ToDictionary(p => p.Name, p => p.Value, StringComparer.Ordinal);
                var rightProperties = right.EnumerateObject()
                    .ToDictionary(p => p.Name, p => p.Value, StringComparer.Ordinal);
                if (leftProperties.Count != rightProperties.Count)
                {
                    return false;
                }

                foreach (var property in leftProperties)
                {
                    if (!rightProperties.TryGetValue(property.Key, out var otherValue) ||
                        !ElementEquals(property.Value, otherValue))
                    {
                        return false;
                    }
                }

                return true;
            }
            case JsonValueKind.Array:
            {
                var leftItems = left.EnumerateArray().ToList();
                var rightItems = right.EnumerateArray().ToList();
                if (leftItems.Count != rightItems.Count)
                {
                    return false;
                }

                for (var i = 0; i < leftItems.Count; i++)
                {
                    if (!ElementEquals(leftItems[i], rightItems[i]))
                    {
                        return false;
                    }
                }

                return true;
            }
            case JsonValueKind.String:
                return string.Equals(left.GetString(), right.GetString(), StringComparison.Ordinal);
            case JsonValueKind.Number:
                if (left.TryGetDecimal(out var leftNumber) && right.TryGetDecimal(out var rightNumber))
                {
                    return leftNumber == rightNumber;
                }

                return left.GetDouble() == right.GetDouble();
            case JsonValueKind.Null:
            case JsonValueKind.True:
            case JsonValueKind.False:
                return true;
            default:
                return left.GetRawText() == right.GetRawText();
        }
    }
}
