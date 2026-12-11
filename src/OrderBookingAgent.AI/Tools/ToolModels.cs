using System.ComponentModel;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace OrderBookingAgent.AI.Tools;

/// <summary>Shared JSON settings for tool arguments and results (camelCase, string enums).</summary>
public static class AgentJson
{
    public static readonly JsonSerializerOptions Options = CreateOptions();

    private static JsonSerializerOptions CreateOptions()
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web)
        {
            DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
            TypeInfoResolver = new System.Text.Json.Serialization.Metadata.DefaultJsonTypeInfoResolver()
        };
        options.Converters.Add(new JsonStringEnumConverter());
        options.MakeReadOnly();
        return options;
    }
}

[Description("A product and quantity to order.")]
public sealed record ToolOrderItem(
    [property: Description("Catalog product id returned by SearchProducts. Never guess an id.")] int ProductId,
    [property: Description("Number of units (1-50). For UpdateDraftOrder this is the new absolute quantity; 0 removes the product.")] int Quantity);

[Description("Delivery address in India.")]
public sealed record ToolAddress(
    [property: Description("House/flat number and street")] string Line1,
    [property: Description("Landmark or second address line (optional)")] string? Line2,
    [property: Description("City")] string City,
    [property: Description("State")] string State,
    [property: Description("6-digit PIN code")] string PostalCode,
    [property: Description("Country, defaults to India")] string? Country = "India");

/// <summary>
/// Uniform envelope returned by every tool so the model can always tell success, failure, missing input and
/// pending confirmation apart.
/// </summary>
public sealed record ToolResult(
    string Tool,
    string Status,
    bool Success,
    string Message,
    string? ErrorCode = null,
    object? Data = null,
    IReadOnlyList<string>? Details = null);
