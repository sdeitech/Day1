using System.Text.Json;
using Anthropic.Models.Beta.Messages;
using OrderAgent.Web.Data;
using OrderAgent.Web.Models;

namespace OrderAgent.Web.Agent;

public record ToolResult(string Content, bool IsError);

/// <summary>
/// The tools Claude can call, and the code that runs them against <see cref="IOrderStore"/>.
/// Read tools run immediately. Write tools (create/cancel) are first checked and turned into a
/// readable summary, and run only after an operator approves.
/// </summary>
public class OrderTools(IOrderStore store)
{
    private static readonly HashSet<string> ApprovalTools = ["create_order", "cancel_order"];

    public static bool RequiresApproval(string toolName) => ApprovalTools.Contains(toolName);

    public static IReadOnlyList<BetaTool> Definitions { get; } =
    [
        Define("search_products",
            "Search the product catalog by name or SKU. Returns SKU, name, price (INR) and current stock. Pass an empty query to list everything.",
            ObjectSchema(new { query = new { type = "string", description = "Text to match against product name or SKU; empty string for all products" } }, "query")),

        Define("get_order",
            "Get full details and current status of one order by its order id (e.g. ORD-1000).",
            ObjectSchema(new { order_id = new { type = "string" } }, "order_id")),

        Define("list_orders",
            "List orders, newest first. Pass a customer id to filter, or an empty string for all orders.",
            ObjectSchema(new { customer_id = new { type = "string", description = "Customer id such as CUST-1, or empty string for all" } }, "customer_id")),

        Define("create_order",
            "Place a new order. Checks stock first. A human operator must approve before it is placed; if they decline, tell the customer and do not retry without new instructions. Only call once you know the customer id, every SKU and quantity, and the shipping address.",
            ObjectSchema(new
            {
                customer_id = new { type = "string" },
                shipping_address = new { type = "string" },
                items = new
                {
                    type = "array",
                    items = new
                    {
                        type = "object",
                        properties = new { sku = new { type = "string" }, quantity = new { type = "integer" } },
                        required = new[] { "sku", "quantity" },
                        additionalProperties = false,
                    },
                },
            }, "customer_id", "shipping_address", "items")),

        Define("cancel_order",
            "Cancel an order that has not shipped yet and restock its items. A human operator must approve first.",
            ObjectSchema(new { order_id = new { type = "string" }, reason = new { type = "string" } }, "order_id", "reason")),
    ];

    /// <summary>Runs a read-only tool.</summary>
    public ToolResult ExecuteRead(string name, IReadOnlyDictionary<string, JsonElement> input) => Guard(() => name switch
    {
        "search_products" => Ok(store.SearchProducts(Str(input, "query"))),
        "get_order" => store.GetOrder(Str(input, "order_id")) is { } o
            ? Ok(OrderDto.From(o))
            : Error($"Order '{Str(input, "order_id")}' not found."),
        "list_orders" => Ok(store.GetOrders(Str(input, "customer_id")).Select(OrderDto.From)),
        _ => Error($"Unknown tool '{name}'."),
    });

    /// <summary>Checks a write action without doing it. On success, Content is the summary the operator approves.</summary>
    public ToolResult Preview(string name, IReadOnlyDictionary<string, JsonElement> input) => Guard(() =>
    {
        switch (name)
        {
            case "create_order":
            {
                var lines = store.Quote(Items(input));
                var text = $"Place order for {Str(input, "customer_id")}, ship to {Str(input, "shipping_address")}: " +
                           string.Join("; ", lines.Select(l => $"{l.Quantity} x {l.Name} ({l.Sku}) @ Rs.{l.UnitPrice:0.##}")) +
                           $". Total Rs.{lines.Sum(l => l.LineTotal):0.##}";
                return new ToolResult(text, false);
            }
            case "cancel_order":
            {
                var id = Str(input, "order_id");
                var order = store.GetOrder(id) ?? throw new OrderRuleException($"Order '{id}' not found.");
                InMemoryOrderStore.EnsureCancellable(order);
                return new ToolResult($"Cancel order {order.OrderId} for {order.CustomerId} (Rs.{order.Total:0.##}). Reason: {Str(input, "reason")}", false);
            }
            default:
                return Error($"Unknown write tool '{name}'.");
        }
    });

    /// <summary>Performs an approved write action.</summary>
    public ToolResult ExecuteWrite(string name, IReadOnlyDictionary<string, JsonElement> input) => Guard(() => name switch
    {
        "create_order" => Ok(OrderDto.From(store.PlaceOrder(Str(input, "customer_id"), Items(input), Str(input, "shipping_address")))),
        "cancel_order" => Ok(OrderDto.From(store.CancelOrder(Str(input, "order_id")))),
        _ => Error($"Unknown write tool '{name}'."),
    });

    // ---------- helpers ----------

    private static ToolResult Guard(Func<ToolResult> action)
    {
        try { return action(); }
        catch (OrderRuleException ex) { return Error(ex.Message); }
        catch (Exception ex) when (ex is FormatException or KeyNotFoundException or InvalidOperationException)
        {
            return Error($"Invalid tool input: {ex.Message}");
        }
    }

    private static ToolResult Ok(object value) => new(JsonSerializer.Serialize(value), false);
    private static ToolResult Error(string message) => new(message, true);

    private static string Str(IReadOnlyDictionary<string, JsonElement> input, string key) =>
        input.TryGetValue(key, out var v) && v.ValueKind == JsonValueKind.String
            ? v.GetString()!
            : throw new FormatException($"Missing or invalid '{key}'.");

    private static List<(string Sku, int Quantity)> Items(IReadOnlyDictionary<string, JsonElement> input)
    {
        if (!input.TryGetValue("items", out var arr) || arr.ValueKind != JsonValueKind.Array)
            throw new FormatException("Missing or invalid 'items'.");
        return arr.EnumerateArray()
            .Select(i => (i.GetProperty("sku").GetString() ?? "", i.GetProperty("quantity").GetInt32()))
            .ToList();
    }

    private static JsonElement Json(object o) => JsonSerializer.SerializeToElement(o);

    /// <summary>Strict JSON schema: listed properties required, no extra keys.</summary>
    private static InputSchema ObjectSchema(object properties, params string[] required) =>
        InputSchema.FromRawUnchecked(new Dictionary<string, JsonElement>
        {
            ["type"] = Json("object"),
            ["properties"] = Json(properties),
            ["required"] = Json(required),
            ["additionalProperties"] = Json(false),
        });

    private static BetaTool Define(string name, string description, InputSchema schema) => new()
    {
        Name = name,
        Description = description,
        Strict = true,
        InputSchema = schema,
    };
}
