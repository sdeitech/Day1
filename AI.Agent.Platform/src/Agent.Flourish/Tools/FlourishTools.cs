using System.ComponentModel;
using System.ComponentModel.DataAnnotations;
using System.Globalization;
using System.Text.Json;
using Agent.Application.Abstractions;
using Agent.Application.Tools;
using Agent.Domain.Enums;
using Agent.Flourish.Integration;
using Agent.Shared.Common;
using Microsoft.Extensions.Options;

namespace Agent.Flourish.Tools;

internal static class FlourishKeys
{
    public const string AgentType = FlourishAgent.Type;
    public const string CustomerId = "customerId";
    public const string CustomerFirstName = "customerFirstName";
    public const string CartId = "cartId";
    public const string AddressId = "deliveryAddressId";
    public const string AddressSummary = "deliveryAddress";
    public const string DeliveryOptionId = "deliveryOptionId";
    public const string DiscountCode = "discountCode";
    public const string OrderId = "orderId";
    public const string VerificationAttempts = "verificationAttempts";

    public static readonly IReadOnlySet<WorkflowState> CommitStates = new HashSet<WorkflowState> { WorkflowState.AwaitingConfirmation };

    public static string Money(decimal value, string currency) => $"{value.ToString("0.00", CultureInfo.InvariantCulture)} {currency}";

    public static object CartBlock(CartDto cart, QuoteDto? quote = null) => new
    {
        cartId = cart.Id,
        currency = cart.Currency,
        items = (quote?.Items ?? cart.Items).Select(i => new { variantId = i.VariantId, name = $"{i.ProductName} – {i.VariantName}", quantity = i.Quantity, unitPrice = i.UnitPrice, lineTotal = i.LineTotal }),
        subtotal = quote?.Subtotal ?? cart.Items.Sum(i => i.LineTotal),
        discount = quote?.Discount ?? 0,
        tax = quote?.Tax,
        deliveryFee = quote?.DeliveryFee,
        total = quote?.Total,
    };

    public static object OrderItem(OrderDto o) => new
    {
        orderId = o.Id, status = o.Status, total = o.Total, currency = o.Currency, deliveryOption = o.DeliveryOption,
        estimatedDelivery = o.EstimatedDelivery.ToString("yyyy-MM-dd"), items = o.Items.Select(i => new { name = $"{i.ProductName} – {i.VariantName}", i.Quantity }),
    };
}

// ------------------------------------------------------------------ catalogue

public sealed class SearchProductsArgs
{
    [StringLength(100)] [Description("What the customer is looking for, e.g. 'red roses' or 'orchid'.")]
    public string? Query { get; init; }
    [StringLength(40)] [Description("Optional category: bouquets, plants, gifts, accessories.")]
    public string? Category { get; init; }
}

public sealed class SearchProductsTool(IFlourishApiClient api) : AgentToolBase<SearchProductsArgs>
{
    public override string Name => "search_products";
    public override string Description => "Searches the product catalogue. Returns products with variants, authoritative prices and stock status.";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Read;

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, SearchProductsArgs args, CancellationToken ct)
    {
        var products = await api.SearchProductsAsync(args.Query, args.Category, ct);
        if (context.Workflow.Intent is null) context.Workflow.SetIntent("place_order");
        var items = new List<object>();
        foreach (var p in products.Take(8))
            foreach (var v in p.Variants)
            {
                var stock = await api.GetInventoryAsync(v.Id, ct);
                items.Add(new { productId = p.Id, variantId = v.Id, name = $"{p.Name} – {v.Name}", description = p.Description, price = v.Price, currency = v.Currency, inStock = (stock?.Available ?? 0) > 0, imageUrl = p.ImageUrl });
            }
        if (items.Count == 0) return ToolResult.Ok(new { products = items, note = "Nothing matched. Suggest categories: bouquets, plants, gifts, accessories." });
        return ToolResult.Ok(new { products = items }, new UiBlock(UiBlockTypes.Products, "Products", new { items }));
    }
}

public sealed class ProductIdArgs
{
    [Required, StringLength(60)] [Description("productId from search_products.")]
    public string ProductId { get; init; } = string.Empty;
}

public sealed class GetProductDetailsTool(IFlourishApiClient api) : AgentToolBase<ProductIdArgs>
{
    public override string Name => "get_product_details";
    public override string Description => "Returns details, variants, prices and stock for one product.";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Read;

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, ProductIdArgs args, CancellationToken ct)
    {
        var product = await api.GetProductAsync(args.ProductId, ct);
        if (product is null) return ToolResult.Fail("product_not_found", "Product not found. Use search_products.");
        var variants = new List<object>();
        foreach (var v in product.Variants)
            variants.Add(new { variantId = v.Id, name = v.Name, price = v.Price, currency = v.Currency, available = (await api.GetInventoryAsync(v.Id, ct))?.Available ?? 0 });
        return ToolResult.Ok(new { productId = product.Id, name = product.Name, description = product.Description, category = product.Category, variants });
    }
}

public sealed class CheckInventoryArgs
{
    [Required, StringLength(60)] public string VariantId { get; init; } = string.Empty;
    [Range(1, 100)] public int Quantity { get; init; } = 1;
}

public sealed class CheckInventoryTool(IFlourishApiClient api) : AgentToolBase<CheckInventoryArgs>
{
    public override string Name => "check_inventory";
    public override string Description => "Checks real-time stock for a product variant and quantity.";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Read;

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, CheckInventoryArgs args, CancellationToken ct)
    {
        var stock = await api.GetInventoryAsync(args.VariantId, ct);
        if (stock is null) return ToolResult.Fail("variant_not_found", "Unknown variant id.");
        return ToolResult.Ok(new { variantId = args.VariantId, requested = args.Quantity, available = stock.Available, sufficient = stock.Available >= args.Quantity });
    }
}

// ------------------------------------------------------------------ customer

public sealed class VerifyCustomerArgs
{
    [Required, EmailAddress, StringLength(120)] [Description("Customer account email.")]
    public string Email { get; init; } = string.Empty;
    [Required, RegularExpression(@"^\d{4}$")] [Description("Last 4 digits of the phone number on the account.")]
    public string PhoneLast4 { get; init; } = string.Empty;
}

public sealed class VerifyCustomerTool(IFlourishApiClient api) : AgentToolBase<VerifyCustomerArgs>
{
    public override string Name => "verify_customer";
    public override string Description => "Verifies the customer's account (email + last 4 digits of phone). Required before cart, ordering or order lookups.";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Sensitive;

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, VerifyCustomerArgs args, CancellationToken ct)
    {
        var attempts = int.TryParse(context.Workflow.Get(FlourishKeys.VerificationAttempts), out var a) ? a : 0;
        if (attempts >= 3) return ToolResult.Fail("verification_locked", "Too many failed attempts. Offer a human handover.");
        var customer = await api.VerifyCustomerAsync(args.Email, args.PhoneLast4, ct);
        if (customer is null)
        {
            context.Workflow.Set(FlourishKeys.VerificationAttempts, (attempts + 1).ToString(CultureInfo.InvariantCulture));
            return ToolResult.Fail("verification_failed", "Details did not match an account. Ask the customer to re-check.");
        }
        context.Workflow.Set(FlourishKeys.VerificationAttempts, null);
        context.Workflow.Set(FlourishKeys.CustomerId, customer.Id);
        context.Workflow.Set(FlourishKeys.CustomerFirstName, customer.FirstName);
        context.Workflow.MarkIdentityVerified(customer.Id, "customer");
        return ToolResult.Ok(new { verified = true, firstName = customer.FirstName });
    }
}

// ------------------------------------------------------------------ cart

internal static class CartAccess
{
    /// <summary>The cart id always comes from server-side workflow state, never from the LLM.</summary>
    public static async Task<CartDto> GetOrCreateAsync(IFlourishApiClient api, ToolContext context, CancellationToken ct)
    {
        var cartId = context.Workflow.Get(FlourishKeys.CartId);
        if (cartId is not null && await api.GetCartAsync(cartId, ct) is { } existing && existing.CustomerId == context.Workflow.VerifiedSubjectId)
            return existing;
        var cart = await api.CreateCartAsync(context.Workflow.VerifiedSubjectId!, ct);
        context.Workflow.Set(FlourishKeys.CartId, cart.Id);
        return cart;
    }
}

public sealed class CreateCartTool(IFlourishApiClient api) : AgentToolBase<NoArguments>
{
    public override string Name => "create_cart";
    public override string Description => "Creates (or returns) the verified customer's shopping cart.";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Mutate;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, NoArguments args, CancellationToken ct)
    {
        var cart = await CartAccess.GetOrCreateAsync(api, context, ct);
        return ToolResult.Ok(new { cartId = cart.Id, items = cart.Items.Count }, new UiBlock(UiBlockTypes.Cart, "Your cart", FlourishKeys.CartBlock(cart)));
    }
}

public sealed class CartItemArgs
{
    [Required, StringLength(60)] [Description("variantId from search_products.")]
    public string VariantId { get; init; } = string.Empty;
    [Range(1, 50)] [Description("Quantity (default 1).")]
    public int Quantity { get; init; } = 1;
}

public sealed class AddCartItemTool(IFlourishApiClient api) : AgentToolBase<CartItemArgs>
{
    public override string Name => "add_cart_item";
    public override string Description => "Adds a product variant to the verified customer's cart (stock checked by the store system).";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Mutate;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, CartItemArgs args, CancellationToken ct)
    {
        var cart = await CartAccess.GetOrCreateAsync(api, context, ct);
        var current = cart.Items.FirstOrDefault(i => i.VariantId == args.VariantId)?.Quantity ?? 0;
        cart = await api.SetItemQuantityAsync(cart.Id, args.VariantId, current + args.Quantity, ct);
        context.Workflow.Advance(WorkflowState.InformationCollected);
        context.Workflow.Set("cartVersion", cart.Version.ToString(CultureInfo.InvariantCulture));
        return ToolResult.Ok(new { cartId = cart.Id, items = cart.Items.Select(i => new { i.VariantId, i.ProductName, i.VariantName, i.Quantity, i.LineTotal }) },
            new UiBlock(UiBlockTypes.Cart, "Your cart", FlourishKeys.CartBlock(cart)));
    }
}

public sealed class UpdateCartItemArgs
{
    [Required, StringLength(60)] public string VariantId { get; init; } = string.Empty;
    [Range(0, 50)] [Description("New quantity; 0 removes the item.")]
    public int Quantity { get; init; }
}

public sealed class UpdateCartItemTool(IFlourishApiClient api) : AgentToolBase<UpdateCartItemArgs>
{
    public override string Name => "update_cart_item";
    public override string Description => "Changes the quantity of an item in the cart (0 removes it).";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Mutate;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, UpdateCartItemArgs args, CancellationToken ct)
    {
        var cart = await CartAccess.GetOrCreateAsync(api, context, ct);
        cart = await api.SetItemQuantityAsync(cart.Id, args.VariantId, args.Quantity, ct);
        context.Workflow.Set("cartVersion", cart.Version.ToString(CultureInfo.InvariantCulture));
        return ToolResult.Ok(new { cartId = cart.Id, itemCount = cart.Items.Count }, new UiBlock(UiBlockTypes.Cart, "Your cart", FlourishKeys.CartBlock(cart)));
    }
}

public sealed class RemoveCartItemArgs
{
    [Required, StringLength(60)] public string VariantId { get; init; } = string.Empty;
}

public sealed class RemoveCartItemTool(IFlourishApiClient api) : AgentToolBase<RemoveCartItemArgs>
{
    public override string Name => "remove_cart_item";
    public override string Description => "Removes an item from the cart.";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Mutate;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, RemoveCartItemArgs args, CancellationToken ct)
    {
        var cart = await CartAccess.GetOrCreateAsync(api, context, ct);
        cart = await api.SetItemQuantityAsync(cart.Id, args.VariantId, 0, ct);
        context.Workflow.Set("cartVersion", cart.Version.ToString(CultureInfo.InvariantCulture));
        return ToolResult.Ok(new { cartId = cart.Id, itemCount = cart.Items.Count }, new UiBlock(UiBlockTypes.Cart, "Your cart", FlourishKeys.CartBlock(cart)));
    }
}

public sealed class CalculateTotalArgs
{
    [StringLength(30)] [Description("Optional discount code provided by the customer.")]
    public string? DiscountCode { get; init; }
}

public sealed class CalculateOrderTotalTool(IFlourishApiClient api) : AgentToolBase<CalculateTotalArgs>
{
    public override string Name => "calculate_order_total";
    public override string Description =>
        "Gets the authoritative order total (subtotal, discount, tax, delivery fee) from the store system. Never calculate prices yourself.";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Read;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, CalculateTotalArgs args, CancellationToken ct)
    {
        var cart = await CartAccess.GetOrCreateAsync(api, context, ct);
        if (cart.Items.Count == 0) return ToolResult.Fail("cart_empty", "The cart is empty.");
        var quote = await api.QuoteAsync(cart.Id, args.DiscountCode ?? context.Workflow.Get(FlourishKeys.DiscountCode), context.Workflow.Get(FlourishKeys.DeliveryOptionId), ct);
        if (quote.DiscountCode is not null) context.Workflow.Set(FlourishKeys.DiscountCode, quote.DiscountCode);
        return ToolResult.Ok(new { quote.Subtotal, quote.Discount, quote.DiscountMessage, quote.Tax, quote.DeliveryFee, quote.Total, quote.Currency,
                deliveryIncluded = context.Workflow.Get(FlourishKeys.DeliveryOptionId) is not null },
            new UiBlock(UiBlockTypes.Cart, "Order total", FlourishKeys.CartBlock(cart, quote)));
    }
}

// ------------------------------------------------------------------ delivery

public sealed class AddressArgs
{
    [Required, StringLength(120, MinimumLength = 3)] public string Line1 { get; init; } = string.Empty;
    [StringLength(120)] public string? Line2 { get; init; }
    [Required, StringLength(80, MinimumLength = 2)] public string City { get; init; } = string.Empty;
    [Required, StringLength(12, MinimumLength = 3)] public string PostalCode { get; init; } = string.Empty;
    [Required, StringLength(40, MinimumLength = 2)] [Description("Country, e.g. US.")]
    public string Country { get; init; } = "US";
}

public sealed class ValidateDeliveryAddressTool(IFlourishApiClient api) : AgentToolBase<AddressArgs>
{
    public override string Name => "validate_delivery_address";
    public override string Description => "Validates the delivery address and checks the area is served. Required before delivery options.";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Sensitive;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, AddressArgs args, CancellationToken ct)
    {
        var address = await api.ValidateAddressAsync(context.Workflow.VerifiedSubjectId!, new AddressRequest(args.Line1, args.Line2, args.City, args.PostalCode, args.Country), ct);
        if (!address.Deliverable) return ToolResult.Fail("address_not_deliverable", address.Message ?? "Address not deliverable.");
        context.Workflow.Set(FlourishKeys.AddressId, address.Id);
        context.Workflow.Set(FlourishKeys.AddressSummary, address.Summary);
        context.Workflow.Set(FlourishKeys.DeliveryOptionId, null);
        return ToolResult.Ok(new { valid = true, address = address.Summary, next = "Call get_delivery_options." });
    }
}

public sealed class GetDeliveryOptionsTool(IFlourishApiClient api) : AgentToolBase<NoArguments>
{
    public override string Name => "get_delivery_options";
    public override string Description => "Lists delivery options, fees and estimated dates for the validated address.";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Read;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, NoArguments args, CancellationToken ct)
    {
        var addressId = context.Workflow.Get(FlourishKeys.AddressId);
        if (addressId is null) return ToolResult.Fail("address_required", "Validate the delivery address first (validate_delivery_address).");
        var options = await api.GetDeliveryOptionsAsync(addressId, ct);
        return ToolResult.Ok(new { options = options.Select(o => new { deliveryOptionId = o.Id, o.Name, o.Fee, estimatedDate = o.EstimatedDate.ToString("yyyy-MM-dd") }) });
    }
}

// ------------------------------------------------------------------ order

public sealed class PrepareOrderArgs
{
    [Required, StringLength(30)] [Description("deliveryOptionId from get_delivery_options.")]
    public string DeliveryOptionId { get; init; } = string.Empty;
    [StringLength(30)] [Description("Optional discount code.")]
    public string? DiscountCode { get; init; }
}

internal sealed record OrderPayload(string CustomerId, string CartId, int CartVersion, string AddressId, string DeliveryOptionId, string? DiscountCode, decimal Total, string Currency);

public sealed class PrepareOrderTool(IFlourishApiClient api, IConfirmationService confirmations) : AgentToolBase<PrepareOrderArgs>
{
    public override string Name => "prepare_order";
    public override string Description =>
        "Validates cart, stock, address and delivery, gets the authoritative total and shows an order summary for the customer to confirm. Does NOT place the order.";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Prepare;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, PrepareOrderArgs args, CancellationToken ct)
    {
        var cart = await CartAccess.GetOrCreateAsync(api, context, ct);
        if (cart.Items.Count == 0) return ToolResult.Fail("cart_empty", "The cart is empty.");
        var addressId = context.Workflow.Get(FlourishKeys.AddressId);
        if (addressId is null) return ToolResult.Fail("address_required", "Validate the delivery address first.");
        var options = await api.GetDeliveryOptionsAsync(addressId, ct);
        var option = options.FirstOrDefault(o => o.Id == args.DeliveryOptionId);
        if (option is null) return ToolResult.Fail("invalid_delivery_option", "Unknown delivery option. Call get_delivery_options.");
        foreach (var item in cart.Items)
            if (((await api.GetInventoryAsync(item.VariantId, ct))?.Available ?? 0) < item.Quantity)
                return ToolResult.Fail("insufficient_stock", $"{item.ProductName} – {item.VariantName} is not available in quantity {item.Quantity}.");

        var quote = await api.QuoteAsync(cart.Id, args.DiscountCode ?? context.Workflow.Get(FlourishKeys.DiscountCode), option.Id, ct);
        context.Workflow.SetIntent("place_order");
        context.Workflow.Set(FlourishKeys.DeliveryOptionId, option.Id);
        if (quote.DiscountCode is not null) context.Workflow.Set(FlourishKeys.DiscountCode, quote.DiscountCode);
        context.Workflow.Advance(WorkflowState.AvailabilityValidated);

        var details = new Dictionary<string, string>();
        foreach (var item in quote.Items) details[$"{item.ProductName} – {item.VariantName}"] = $"{item.Quantity} × {FlourishKeys.Money(item.UnitPrice, quote.Currency)}";
        details["Subtotal"] = FlourishKeys.Money(quote.Subtotal, quote.Currency);
        if (quote.Discount > 0) details[$"Discount ({quote.DiscountCode})"] = "-" + FlourishKeys.Money(quote.Discount, quote.Currency);
        var requestedCode = args.DiscountCode ?? context.Workflow.Get(FlourishKeys.DiscountCode);
        var rejectedCode = !string.IsNullOrWhiteSpace(requestedCode) && quote.DiscountCode is null ? requestedCode.Trim().ToUpperInvariant() : null;
        if (rejectedCode is not null) details[$"Discount code {rejectedCode}"] = "Not valid – not applied";
        details["Tax"] = FlourishKeys.Money(quote.Tax, quote.Currency);
        details[option.Name] = FlourishKeys.Money(quote.DeliveryFee, quote.Currency);
        details["Estimated delivery"] = option.EstimatedDate.ToString("ddd d MMM yyyy", CultureInfo.InvariantCulture);
        details["Deliver to"] = context.Workflow.Get(FlourishKeys.AddressSummary) ?? "Validated address";
        details["Total"] = FlourishKeys.Money(quote.Total, quote.Currency);

        var summary = $"Order of {quote.Items.Sum(i => i.Quantity)} item(s), total {FlourishKeys.Money(quote.Total, quote.Currency)}, {option.Name}";
        var payload = new OrderPayload(context.Workflow.VerifiedSubjectId!, cart.Id, quote.CartVersion, addressId, option.Id, quote.DiscountCode, quote.Total, quote.Currency);
        var (record, block) = await confirmations.CreateAsync(context, new ConfirmationRequest("order", "confirm_order", payload, summary, details), ct);
        return ToolResult.Ok(new { awaitingConfirmation = true, confirmationId = record.Id, summary, total = quote.Total, currency = quote.Currency,
                discountApplied = quote.DiscountCode, discount = quote.Discount, rejectedDiscountCode = rejectedCode,
                discountMessage = rejectedCode is null ? quote.DiscountMessage : $"Discount code {rejectedCode} is not valid and was NOT applied. Tell the customer.",
                note = "Summary card shown. Ask the customer to confirm. Do not say the order is placed." },
            new UiBlock(UiBlockTypes.Cart, "Order total", FlourishKeys.CartBlock(cart, quote)), block);
    }
}

public sealed class ConfirmOrderTool(IFlourishApiClient api, IConfirmationService confirmations, ITransactionService transactions,
    INotificationService notifications, IOptions<FlourishOptions> options) : AgentToolBase<NoArguments>
{
    public override string Name => "confirm_order";
    public override string Description => "Places an order the customer explicitly confirmed. Platform-executed only.";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Commit;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true, AllowedStates = FlourishKeys.CommitStates, Timeout = TimeSpan.FromSeconds(40) };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, NoArguments args, CancellationToken ct)
    {
        var confirmation = context.AcceptedConfirmation!;
        var payload = confirmations.ReadPayload<OrderPayload>(confirmation);
        if (payload.CustomerId != context.Workflow.VerifiedSubjectId) return ToolResult.Fail("identity_mismatch", "Verified customer mismatch.");

        // Re-quote: if anything changed (cart, price, discount), the previous confirmation is invalid.
        var quote = await api.QuoteAsync(payload.CartId, payload.DiscountCode, payload.DeliveryOptionId, ct);
        if (quote.CartVersion != payload.CartVersion || quote.Total != payload.Total)
        {
            await confirmations.MarkExecutedAsync(confirmation, ct);
            context.Workflow.SetPendingConfirmation(null);
            context.Workflow.TransitionTo(WorkflowState.RequiresClarification);
            return new ToolResult
            {
                Success = false, ErrorCode = "price_changed", ErrorMessage = "Cart or price changed.", Data = new { error = "price_changed" },
                UserMessage = $"The order details changed since the summary (new total {FlourishKeys.Money(quote.Total, quote.Currency)}), so nothing was charged or placed. Shall I prepare an updated summary?",
            };
        }

        var paymentRequired = options.Value.PaymentRequired;
        PaymentSessionDto? session = null;
        var result = await transactions.ExecuteAsync(context, new TransactionRequest(TransactionKind.Order, confirmation, payload.Total, payload.Currency),
            async (key, token) =>
            {
                var order = await api.CreateOrderAsync(new CreateOrderRequest(payload.CustomerId, payload.CartId, payload.CartVersion, payload.AddressId,
                    payload.DeliveryOptionId, payload.DiscountCode, payload.Total), key, token);
                if (paymentRequired && order.Status == "pending_payment")
                    session = await api.CreatePaymentSessionAsync(order.Id, context.TenantId, token);
                return (order.Id, JsonSerializer.Serialize(FlourishKeys.OrderItem(order)), paymentRequired ? TransactionStatus.PendingPayment : TransactionStatus.Completed);
            }, ct);

        var demo = context.IsDemo ? " (DEMO – synthetic order, no real charge or delivery)" : string.Empty;
        switch (result.Status)
        {
            case TransactionStatus.PendingPayment or TransactionStatus.Completed:
                context.Workflow.Set(FlourishKeys.OrderId, result.ExternalReference);
                context.Workflow.Set(FlourishKeys.CartId, null);
                var order = await api.GetOrderAsync(result.ExternalReference!, ct);
                if (session is null && result.Status == TransactionStatus.PendingPayment && order?.Status == "pending_payment" && result.WasDuplicate)
                    session = await api.CreatePaymentSessionAsync(order.Id, context.TenantId, ct);
                if (context.Agent.NotifyOnTransaction)
                    await notifications.SendAsync(new NotificationMessage(context.TenantId, context.Agent.Key, payload.CustomerId, "order-created",
                        new Dictionary<string, string> { ["orderId"] = result.ExternalReference! }), ct);

                var blocks = new List<UiBlock>
                {
                    new(UiBlockTypes.Transaction, "Order created", new
                    {
                        reference = result.ExternalReference, kind = "order", status = order?.Status ?? result.Status.ToString(), isDemo = context.IsDemo,
                        details = new Dictionary<string, string> { ["Total"] = FlourishKeys.Money(payload.Total, payload.Currency), ["Status"] = order?.Status ?? "created" },
                    }),
                };
                if (session is not null)
                    blocks.Add(new UiBlock(UiBlockTypes.Payment, "Complete your payment", new { paymentUrl = session.Url, amount = session.Amount, currency = session.Currency, expiresAt = session.ExpiresAt, isDemo = context.IsDemo }));

                var message = session is not null
                    ? $"Your order {result.ExternalReference} has been created{demo}. Please complete payment of {FlourishKeys.Money(payload.Total, payload.Currency)} on the secure payment page — the order is confirmed once payment succeeds. I never ask for card details in chat."
                    : $"Your order {result.ExternalReference} is confirmed{demo}. Total {FlourishKeys.Money(payload.Total, payload.Currency)}.";
                return new ToolResult { Success = true, Data = new { status = order?.Status, reference = result.ExternalReference, paymentUrl = session?.Url }, UserMessage = message, Blocks = blocks };

            case TransactionStatus.Unknown:
                return new ToolResult
                {
                    Success = false, ErrorCode = "transaction_status_unknown", ErrorMessage = result.ErrorMessage, Data = new { status = "unknown" },
                    UserMessage = "The store system didn't respond in time, so I'm verifying whether your order was created. Please don't order again — I'll update you here.",
                };
            default:
                return new ToolResult
                {
                    Success = false, ErrorCode = "transaction_failed", ErrorMessage = result.ErrorMessage, Data = new { status = "failed", error = result.ErrorMessage },
                    UserMessage = $"I'm sorry — the order could not be placed: {result.ErrorMessage} Nothing was charged.",
                };
        }
    }
}

public sealed class OrderIdArgs
{
    [Required, StringLength(40)] [Description("Order reference, e.g. ORD-1A2B3C4D.")]
    public string OrderId { get; init; } = string.Empty;
}

internal static class OrderOwnership
{
    public static async Task<OrderDto?> LoadOwnedAsync(IFlourishApiClient api, ToolContext context, string orderId, CancellationToken ct)
    {
        var order = await api.GetOrderAsync(orderId.Trim().ToUpperInvariant(), ct);
        return order is not null && order.CustomerId == context.Workflow.VerifiedSubjectId ? order : null;
    }
}

public sealed class CreatePaymentSessionTool(IFlourishApiClient api) : AgentToolBase<OrderIdArgs>
{
    public override string Name => "create_payment_session";
    public override string Description => "Creates a new secure hosted payment link for the customer's unpaid order. Never collect card details in chat.";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Mutate;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, OrderIdArgs args, CancellationToken ct)
    {
        var order = await OrderOwnership.LoadOwnedAsync(api, context, args.OrderId, ct);
        if (order is null) return ToolResult.Fail("order_not_found", "No order with that reference for this customer.");
        if (order.Status != "pending_payment") return ToolResult.Fail("payment_not_required", $"Order status is {order.Status}; no payment needed.");
        var session = await api.CreatePaymentSessionAsync(order.Id, context.TenantId, ct);
        return ToolResult.Ok(new { paymentUrl = session.Url, amount = session.Amount, currency = session.Currency },
            new UiBlock(UiBlockTypes.Payment, "Complete your payment", new { paymentUrl = session.Url, amount = session.Amount, currency = session.Currency, expiresAt = session.ExpiresAt, isDemo = context.IsDemo }));
    }
}

public sealed class GetOrderStatusTool(IFlourishApiClient api) : AgentToolBase<OrderIdArgs>
{
    public override string Name => "get_order_status";
    public override string Description => "Returns the status of one of the verified customer's orders.";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Read;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, OrderIdArgs args, CancellationToken ct)
    {
        var order = await OrderOwnership.LoadOwnedAsync(api, context, args.OrderId, ct);
        return order is null ? ToolResult.Fail("order_not_found", "No order with that reference for this customer.") : ToolResult.Ok(FlourishKeys.OrderItem(order));
    }
}

public sealed class CancelOrderArgs
{
    [Required, StringLength(40)] public string OrderId { get; init; } = string.Empty;
    [StringLength(200)] public string? Reason { get; init; }
}

internal sealed record CancelOrderPayload(string CustomerId, string OrderId, string Reason);

public sealed class CancelOrderTool(IFlourishApiClient api, IConfirmationService confirmations) : AgentToolBase<CancelOrderArgs>
{
    public override string Name => "cancel_order";
    public override string Description => "Prepares cancellation of the customer's order and shows a summary to confirm. Does NOT cancel yet.";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Prepare;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, CancelOrderArgs args, CancellationToken ct)
    {
        var order = await OrderOwnership.LoadOwnedAsync(api, context, args.OrderId, ct);
        if (order is null) return ToolResult.Fail("order_not_found", "No order with that reference for this customer.");
        if (order.Status is not ("pending_payment" or "confirmed" or "paid")) return ToolResult.Fail("order_not_cancellable", $"Order status '{order.Status}' cannot be cancelled.");

        context.Workflow.SetIntent("cancel_order");
        context.Workflow.Set(FlourishKeys.OrderId, order.Id);
        var details = new Dictionary<string, string>
        {
            ["Order"] = order.Id, ["Status"] = order.Status, ["Total"] = FlourishKeys.Money(order.Total, order.Currency),
            ["Refund"] = order.Status == "paid" ? "A refund will be initiated to the original payment method." : "No payment was taken.",
        };
        var (record, block) = await confirmations.CreateAsync(context, new ConfirmationRequest("order-cancellation", "confirm_order_cancellation",
            new CancelOrderPayload(context.Workflow.VerifiedSubjectId!, order.Id, args.Reason ?? "Cancelled by customer"), $"Cancel order {order.Id}", details), ct);
        return ToolResult.Ok(new { awaitingConfirmation = true, confirmationId = record.Id }, block);
    }
}

public sealed class ConfirmOrderCancellationTool(IFlourishApiClient api, IConfirmationService confirmations, ITransactionService transactions) : AgentToolBase<NoArguments>
{
    public override string Name => "confirm_order_cancellation";
    public override string Description => "Cancels an order the customer explicitly confirmed. Platform-executed only.";
    public override string AgentType => FlourishKeys.AgentType;
    public override ToolRiskLevel Risk => ToolRiskLevel.Commit;
    public override ToolPolicy Policy => new() { RequiresVerifiedIdentity = true, AllowedStates = FlourishKeys.CommitStates, Timeout = TimeSpan.FromSeconds(40) };

    protected override async Task<ToolResult> ExecuteAsync(ToolContext context, NoArguments args, CancellationToken ct)
    {
        var confirmation = context.AcceptedConfirmation!;
        var payload = confirmations.ReadPayload<CancelOrderPayload>(confirmation);
        if (payload.CustomerId != context.Workflow.VerifiedSubjectId) return ToolResult.Fail("identity_mismatch", "Verified customer mismatch.");

        var result = await transactions.ExecuteAsync(context, new TransactionRequest(TransactionKind.OrderCancellation, confirmation),
            async (key, token) =>
            {
                var order = await api.CancelOrderAsync(payload.OrderId, payload.Reason, key, token);
                return (order.Id, JsonSerializer.Serialize(FlourishKeys.OrderItem(order)), TransactionStatus.Completed);
            }, ct);

        if (result.Status != TransactionStatus.Completed)
            return new ToolResult { Success = false, ErrorCode = "transaction_failed", ErrorMessage = result.ErrorMessage, Data = new { status = result.Status.ToString() },
                UserMessage = $"The cancellation could not be completed: {result.ErrorMessage ?? "status is being verified"}." };

        var order = await api.GetOrderAsync(payload.OrderId, ct);
        var demo = context.IsDemo ? " (DEMO)" : string.Empty;
        return new ToolResult
        {
            Success = true, Data = new { status = order?.Status, reference = payload.OrderId },
            UserMessage = $"Order {payload.OrderId} has been cancelled{demo}." + (order?.Status == "cancelled_refund_pending" ? " A refund has been initiated." : string.Empty),
            Blocks = [new UiBlock(UiBlockTypes.Transaction, "Order cancelled", new { reference = payload.OrderId, kind = "order-cancellation", status = order?.Status ?? "cancelled", isDemo = context.IsDemo, details = new Dictionary<string, string>() })],
        };
    }
}
