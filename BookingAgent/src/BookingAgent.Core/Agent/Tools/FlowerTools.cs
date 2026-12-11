using System.Globalization;
using System.Text.Json;
using BookingAgent.Core.Common;
using BookingAgent.Core.Services;

namespace BookingAgent.Core.Agent.Tools;

public sealed class SearchFlowersTool(IFlowerService flowers) : IReadTool
{
    public string Capability => "flowers";
    public string Label => "Browsing bouquets";

    public AiToolDefinition Definition { get; } = new(
        "search_flowers",
        "Search the flower shop catalog by keyword (e.g. 'roses') and optional maximum price. Returns bouquets, prices and stock.",
        ToolJson.Schema(new
        {
            query = new { type = "string" },
            max_price = new { type = "number" },
        }));

    public async Task<ToolOutcome> ExecuteAsync(ToolContext context, JsonElement input, CancellationToken ct)
    {
        var args = new ToolInput(input);
        var items = await flowers.SearchAsync(args.OptionalString("query"), args.OptionalDecimal("max_price"), ct);
        return ToolJson.Ok(
            new
            {
                delivery_fee = flowers.DeliveryFee,
                bouquets = items.Select(b => new { bouquet_id = b.Id, b.Name, b.Description, b.Price, in_stock = b.InStock }),
            },
            $"Found {items.Count} bouquet(s).");
    }
}

public sealed class ListMyOrdersTool(IFlowerService flowers) : IReadTool
{
    public string Capability => "flowers";
    public string Label => "Checking your orders";

    public AiToolDefinition Definition { get; } = new(
        "list_my_orders",
        "List the current user's flower orders. Use it to verify an order.",
        ToolJson.Schema(new { }));

    public async Task<ToolOutcome> ExecuteAsync(ToolContext context, JsonElement input, CancellationToken ct)
    {
        var items = await flowers.ListAsync(context.UserId, ct);
        return ToolJson.Ok(
            new
            {
                orders = items.Select(o => new
                {
                    order_reference = o.OrderReference,
                    bouquet = o.Bouquet?.Name,
                    recipient = o.RecipientName,
                    deliver_on = o.DeliveryDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                    total = o.Total,
                    status = o.Status.ToString(),
                }),
            },
            $"{items.Count} order(s).");
    }
}

public sealed class OrderFlowersTool(IFlowerService flowers) : ICommitTool
{
    public string Capability => "flowers";
    public string Label => "Preparing your order";

    public AiToolDefinition Definition { get; } = new(
        "order_flowers",
        "Request an order for one bouquet. This does NOT order immediately: the user is shown the full cost and must approve it. " +
        "Call it only when the bouquet, recipient name, delivery address and delivery date are all known; ask the user for any that are missing.",
        ToolJson.Schema(new
        {
            bouquet_id = new { type = "integer", description = "A bouquet_id returned by search_flowers" },
            recipient_name = new { type = "string" },
            delivery_address = new { type = "string" },
            delivery_date = new { type = "string", description = "YYYY-MM-DD" },
            card_message = new { type = "string", description = "Optional gift card text" },
        }, "bouquet_id", "recipient_name", "delivery_address", "delivery_date"));

    public async Task<ConfirmationPrompt> PrepareAsync(ToolContext context, JsonElement input, CancellationToken ct)
    {
        var args = new ToolInput(input);
        var bouquetId = args.RequireInt("bouquet_id");
        var recipient = args.RequireString("recipient_name", 100);
        var address = args.RequireString("delivery_address", 300);
        var date = args.RequireDate("delivery_date");
        var card = args.OptionalString("card_message", 300);

        // A vague address must go back to the user, not into a real delivery.
        if (recipient.Length < 2)
            throw new BusinessRuleException("Please ask the user for the recipient's name.");
        if (address.Length < 8 || !address.Any(char.IsLetter))
            throw new BusinessRuleException("The delivery address looks incomplete. Ask the user for the full street address.");

        // Price comes from the catalog, never from the model.
        var quote = await flowers.QuoteAsync(bouquetId, date, ct);
        string Money(decimal v) => v.ToString("0.00", CultureInfo.InvariantCulture);

        return new ConfirmationPrompt(
            "Confirm flower order",
            [
                new("Bouquet", quote.Bouquet.Name),
                new("Recipient", recipient),
                new("Address", address),
                new("Delivery date", date.ToString("dddd d MMMM yyyy", CultureInfo.InvariantCulture)),
                new("Card message", card ?? "(none)"),
                new("Bouquet price", Money(quote.ItemPrice)),
                new("Delivery fee", Money(quote.DeliveryFee)),
                new("Total", Money(quote.Total)),
            ],
            Fingerprint: $"{bouquetId}|{date:yyyy-MM-dd}|{Money(quote.Total)}");
    }

    public async Task<ToolOutcome> ExecuteApprovedAsync(ToolContext context, JsonElement input, string approvedFingerprint, CancellationToken ct)
    {
        var current = await PrepareAsync(context, input, ct);
        if (current.Fingerprint != approvedFingerprint)
            return ToolJson.Error("The price or availability changed since you approved the summary. Nothing was ordered.");

        var args = new ToolInput(input);
        var quote = await flowers.QuoteAsync(args.RequireInt("bouquet_id"), args.RequireDate("delivery_date"), ct);

        var (order, created) = await flowers.PlaceOrderAsync(
            context.UserId, args.RequireInt("bouquet_id"), args.RequireString("recipient_name", 100),
            args.RequireString("delivery_address", 300), args.RequireDate("delivery_date"),
            args.OptionalString("card_message", 300) ?? "", quote.Total, ct);

        var deliverOn = order.DeliveryDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        return ToolJson.Ok(
            new
            {
                status = "PLACED",
                order_reference = order.OrderReference,
                total = order.Total,
                deliver_on = deliverOn,
                note = created ? null : "An identical order already existed; no duplicate was created.",
            },
            $"Order {order.OrderReference} placed. Total {order.Total.ToString("0.00", CultureInfo.InvariantCulture)}, delivery {deliverOn}.");
    }
}
