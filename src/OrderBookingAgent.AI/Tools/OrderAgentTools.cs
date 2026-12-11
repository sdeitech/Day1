using System.ComponentModel;
using System.Diagnostics;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Logging;
using OrderBookingAgent.Application.Agent;
using OrderBookingAgent.Application.Common;
using OrderBookingAgent.Application.DTOs;
using OrderBookingAgent.Application.Services;

namespace OrderBookingAgent.AI.Tools;

/// <summary>
/// Execution layer: the ONLY capabilities the agent has. Each tool validates its input, delegates to a deterministic
/// application service (never to the database directly), and returns a <see cref="ToolResult"/> envelope.
/// All tools act on the session bound in <see cref="ToolExecutionContext"/>; the model cannot choose a session.
/// </summary>
public sealed class OrderAgentTools(
    ProductCatalogService catalog,
    CustomerService customers,
    DraftOrderService drafts,
    OrderBookingService booking,
    ToolExecutionContext context,
    ILogger<OrderAgentTools> logger)
{
    public static readonly string[] ToolNames =
    [
        nameof(SearchProducts), nameof(GetProductDetails), nameof(CheckInventory), nameof(GetProductPrice),
        nameof(GetCustomerDetails), nameof(CalculateOrderTotal), nameof(ValidateDeliveryAddress), nameof(CreateDraftOrder),
        nameof(UpdateDraftOrder), nameof(GetOrderSummary), nameof(ConfirmOrder), nameof(GetOrderStatus), nameof(CancelOrder)
    ];

    public IList<AITool> CreateTools()
    {
        AIFunction F(Delegate d, string name, string description) => AIFunctionFactory.Create(d, name, description, AgentJson.Options);

        return
        [
            F(SearchProducts, nameof(SearchProducts),
                "Search the product catalog by free text (name, brand, category, SKU). Use this FIRST to map any product the customer mentions to a real productId. Returns real prices and stock."),
            F(GetProductDetails, nameof(GetProductDetails),
                "Get full details (description, price, stock, status) of one product by productId."),
            F(CheckInventory, nameof(CheckInventory),
                "Check whether a quantity of a product is in stock and orderable."),
            F(GetProductPrice, nameof(GetProductPrice),
                "Get the authoritative unit price and any quantity discount for a product and quantity."),
            F(GetCustomerDetails, nameof(GetCustomerDetails),
                "Look up a returning customer's saved profile. Requires BOTH email and phone exactly as the customer gave them."),
            F(CalculateOrderTotal, nameof(CalculateOrderTotal),
                "Calculate subtotal, discounts, GST, delivery and grand total for a list of items without creating an order. Never compute totals yourself."),
            F(ValidateDeliveryAddress, nameof(ValidateDeliveryAddress),
                "Validate and normalise a delivery address (India, 6-digit PIN)."),
            F(CreateDraftOrder, nameof(CreateDraftOrder),
                "Create the draft order for this conversation once products and quantities are known. Customer details and address are optional here and can be added later with UpdateDraftOrder. Returns the priced draft and the list of missing fields."),
            F(UpdateDraftOrder, nameof(UpdateDraftOrder),
                "Modify the active draft: set item quantities (0 removes), remove products, or add/change customer name, email, phone and delivery address. Any change requires a fresh summary and new confirmation."),
            F(GetOrderSummary, nameof(GetOrderSummary),
                "Re-price the draft against the live catalog and get the final summary. When all details are present this marks the draft as awaiting customer confirmation. Always show this summary to the customer before asking them to confirm."),
            F(ConfirmOrder, nameof(ConfirmOrder),
                "Book the order. Only call this right after the customer explicitly approves the latest summary (e.g. 'yes, confirm'). The backend independently verifies the customer's approval, current prices and stock; it rejects the call otherwise."),
            F(GetOrderStatus, nameof(GetOrderStatus),
                "Get the status of a booked order by its order number (format ORD-YYYYMMDD-XXXXXX). Only orders belonging to this customer are visible."),
            F(CancelOrder, nameof(CancelOrder),
                "Cancel the active draft (omit orderNumber) or a booked order by order number (only Confirmed/Processing orders can be cancelled; stock is released). Only call when the customer clearly asks to cancel.")
        ];
    }

    public Task<ToolResult> SearchProducts(
        [Description("Free text such as 'dell laptop', 'wireless mouse', 'black t-shirt'. Empty lists popular products.")] string? query,
        [Description("Optional category filter: Laptops, Keyboards, Accessories, Monitors, Headphones, Apparel, Office Supplies")] string? category = null,
        [Description("Maximum results (1-10)")] int maxResults = 5,
        CancellationToken cancellationToken = default) =>
        RunAsync(nameof(SearchProducts), async () =>
        {
            var result = await catalog.SearchAsync(query, category, Math.Clamp(maxResults, 1, 10), cancellationToken);
            if (!result.Succeeded) return Failure<object>(result.Error!);
            context.AddProducts(result.Data!);
            var message = result.Data!.Count == 0
                ? $"No products match '{query}'. Do not suggest products that are not in the catalog."
                : $"Found {result.Data.Count} matching product(s).";
            return ServiceResult<object>.Success(new { message, count = result.Data.Count, products = result.Data });
        });

    public Task<ToolResult> GetProductDetails(
        [Description("Product id from SearchProducts")] int productId,
        CancellationToken cancellationToken = default) =>
        RunAsync(nameof(GetProductDetails), async () =>
        {
            if (productId <= 0) return Invalid<object>("productId must be a positive number.");
            var result = await catalog.GetDetailsAsync(productId, cancellationToken);
            if (!result.Succeeded) return Failure<object>(result.Error!);
            context.AddProducts([result.Data!]);
            return ServiceResult<object>.Success(new { message = $"{result.Data!.Name}: {result.Data.AvailableQuantity} in stock.", product = result.Data });
        });

    public Task<ToolResult> CheckInventory(
        [Description("Product id from SearchProducts")] int productId,
        [Description("Requested quantity (1-50)")] int quantity,
        CancellationToken cancellationToken = default) =>
        RunAsync(nameof(CheckInventory), async () =>
        {
            if (productId <= 0) return Invalid<object>("productId must be a positive number.");
            var result = await catalog.CheckInventoryAsync(productId, quantity, cancellationToken);
            return result.Succeeded
                ? ServiceResult<object>.Success(new { message = result.Data!.Message, inventory = result.Data })
                : Failure<object>(result.Error!);
        });

    public Task<ToolResult> GetProductPrice(
        [Description("Product id from SearchProducts")] int productId,
        [Description("Quantity to price (1-50)")] int quantity = 1,
        CancellationToken cancellationToken = default) =>
        RunAsync(nameof(GetProductPrice), async () =>
        {
            if (productId <= 0) return Invalid<object>("productId must be a positive number.");
            var result = await catalog.GetPriceAsync(productId, quantity, cancellationToken);
            return result.Succeeded
                ? ServiceResult<object>.Success(new { message = $"{result.Data!.ProductName} x{quantity}: line total {result.Data.LineTotal} {result.Data.Currency}.", price = result.Data })
                : Failure<object>(result.Error!);
        });

    public Task<ToolResult> GetCustomerDetails(
        [Description("Customer's email address")] string email,
        [Description("Customer's 10-digit mobile number")] string phone,
        CancellationToken cancellationToken = default) =>
        RunAsync(nameof(GetCustomerDetails), async () =>
        {
            var result = await customers.GetVerifiedCustomerAsync(context.SessionId, email, phone, cancellationToken);
            return result.Succeeded
                ? ServiceResult<object>.Success(new { message = $"Verified returning customer {result.Data!.FullName}.", customer = result.Data })
                : Failure<object>(result.Error!);
        });

    public Task<ToolResult> CalculateOrderTotal(
        [Description("Items to price")] ToolOrderItem[] items,
        CancellationToken cancellationToken = default) =>
        RunAsync(nameof(CalculateOrderTotal), async () =>
        {
            var result = await drafts.CalculateTotalAsync(ToRequests(items), cancellationToken);
            return result.Succeeded
                ? ServiceResult<object>.Success(new { message = $"Grand total {result.Data!.GrandTotal} {result.Data.Currency}.", totals = result.Data })
                : Failure<object>(result.Error!);
        });

    public Task<ToolResult> ValidateDeliveryAddress(
        [Description("Address to validate")] ToolAddress address,
        CancellationToken cancellationToken = default) =>
        RunAsync(nameof(ValidateDeliveryAddress), () =>
        {
            var result = customers.ValidateAddress(ToAddress(address));
            return Task.FromResult(result.IsValid
                ? ServiceResult<object>.Success(new { message = "Address is valid.", address = result.NormalizedAddress })
                : ServiceResult<object>.Failure(ErrorCodes.ValidationFailed, "Address is invalid: " + string.Join(" ", result.Errors), result.Errors));
        });

    public Task<ToolResult> CreateDraftOrder(
        [Description("Products and quantities")] ToolOrderItem[] items,
        [Description("Customer full name, if known")] string? customerName = null,
        [Description("Customer email, if known")] string? email = null,
        [Description("Customer mobile number, if known")] string? phone = null,
        [Description("Delivery address, if known")] ToolAddress? deliveryAddress = null,
        CancellationToken cancellationToken = default) =>
        RunAsync(nameof(CreateDraftOrder), async () =>
        {
            var result = await drafts.CreateDraftAsync(context.SessionId,
                new CreateDraftRequest(ToRequests(items), Customer(customerName, email, phone), ToAddress(deliveryAddress)), cancellationToken);
            return DraftResult(result, "Draft order created.");
        });

    public Task<ToolResult> UpdateDraftOrder(
        [Description("Items whose quantity should be set (absolute quantity; 0 removes)")] ToolOrderItem[]? setItems = null,
        [Description("Product ids to remove")] int[]? removeProductIds = null,
        [Description("Customer full name")] string? customerName = null,
        [Description("Customer email")] string? email = null,
        [Description("Customer mobile number")] string? phone = null,
        [Description("Delivery address")] ToolAddress? deliveryAddress = null,
        CancellationToken cancellationToken = default) =>
        RunAsync(nameof(UpdateDraftOrder), async () =>
        {
            var result = await drafts.UpdateDraftAsync(context.SessionId,
                new UpdateDraftRequest(setItems is null ? null : ToRequests(setItems), removeProductIds, Customer(customerName, email, phone), ToAddress(deliveryAddress)),
                cancellationToken);
            return DraftResult(result, "Draft order updated.");
        });

    public Task<ToolResult> GetOrderSummary(CancellationToken cancellationToken = default) =>
        RunAsync(nameof(GetOrderSummary), async () =>
        {
            var result = await drafts.GetSummaryAsync(context.SessionId, requestConfirmation: true, cancellationToken);
            return DraftResult(result, result.Data?.AwaitingConfirmation == true
                ? "Final summary ready. Present it and ask the customer to explicitly confirm."
                : "Summary ready, but some details are still missing.");
        });

    public Task<ToolResult> ConfirmOrder(CancellationToken cancellationToken = default) =>
        RunAsync(nameof(ConfirmOrder), async () =>
        {
            var result = await booking.ConfirmAsync(new ConfirmOrderCommand(context.SessionId, ConfirmationChannel.AgentTool), cancellationToken);
            if (result.Data?.Summary is { } summary && !result.Succeeded) context.SetDraft(summary);
            if (!result.Succeeded) return ServiceResult<object>.Failure(result.Error!);
            context.SetConfirmed(result.Data!);
            var message = result.Data!.WasAlreadyConfirmed
                ? $"This order was already booked as {result.Data.OrderNumber}. No duplicate order was created."
                : $"Order booked successfully. Order number {result.Data.OrderNumber}.";
            return ServiceResult<object>.Success(new { message, order = result.Data });
        });

    public Task<ToolResult> GetOrderStatus(
        [Description("Order number, e.g. ORD-20261211-7KQ2XM")] string orderNumber,
        CancellationToken cancellationToken = default) =>
        RunAsync(nameof(GetOrderStatus), async () =>
        {
            var result = await booking.GetStatusAsync(context.SessionId, orderNumber, cancellationToken);
            if (!result.Succeeded) return Failure<object>(result.Error!);
            context.AddVerifiedOrderNumber(result.Data!.OrderNumber);
            return ServiceResult<object>.Success(new { message = $"Order {result.Data.OrderNumber} is {result.Data.Status}.", order = result.Data });
        });

    public Task<ToolResult> CancelOrder(
        [Description("Order number of a booked order; omit to cancel the current draft")] string? orderNumber = null,
        [Description("Reason given by the customer")] string? reason = null,
        CancellationToken cancellationToken = default) =>
        RunAsync(nameof(CancelOrder), async () =>
        {
            if (reason is { Length: > 300 }) reason = reason[..300];
            var result = await booking.CancelAsync(context.SessionId, orderNumber, reason, cancellationToken);
            if (!result.Succeeded) return Failure<object>(result.Error!);
            context.AddVerifiedOrderNumber(result.Data!.OrderNumber);
            var label = result.Data.OrderNumber ?? "The draft order";
            return ServiceResult<object>.Success(new { message = $"{label} has been cancelled.", order = result.Data });
        });

    private ServiceResult<object> DraftResult(ServiceResult<DraftOrderResultDto> result, string successMessage)
    {
        if (!result.Succeeded) return Failure<object>(result.Error!);
        context.SetDraft(result.Data!.Summary);
        var message = result.Data.MissingFields.Count == 0 ? successMessage : $"{successMessage} Missing: {string.Join(", ", result.Data.MissingFields)}.";
        return ServiceResult<object>.Success(new { message, draft = result.Data });
    }

    /// <summary>Common wrapper: call budget, timing, structured logging, exception isolation and audit record.</summary>
    private async Task<ToolResult> RunAsync(string tool, Func<Task<ServiceResult<object>>> action)
    {
        var sw = Stopwatch.StartNew();
        if (!context.IsInitialized)
        {
            return Finish(tool, sw, ToolExecutionStatus.Rejected, "Tool context is not bound to a session.", "NO_SESSION", null, null);
        }

        if (!context.TryBeginCall())
        {
            logger.LogWarning("Tool call budget exceeded in session {SessionId} at {Tool}", context.SessionId, tool);
            return Finish(tool, sw, ToolExecutionStatus.Rejected, "Tool call limit for this turn reached. Stop calling tools and reply to the customer.", "TOOL_LIMIT", null, null);
        }

        try
        {
            var result = await action();
            if (result.Succeeded)
            {
                var message = result.Data?.GetType().GetProperty("message")?.GetValue(result.Data) as string ?? "OK";
                return Finish(tool, sw, ToolExecutionStatus.Succeeded, message, null, result.Data, null);
            }

            var status = result.Error!.Code switch
            {
                ErrorCodes.ConfirmationRequired or ErrorCodes.SummaryNotPresented or ErrorCodes.VersionMismatch or ErrorCodes.PriceChanged => ToolExecutionStatus.RequiresConfirmation,
                ErrorCodes.MissingInformation or ErrorCodes.ValidationFailed => ToolExecutionStatus.RequiresInput,
                _ => ToolExecutionStatus.Failed
            };
            return Finish(tool, sw, status, result.Error.Message, result.Error.Code, result.Data, result.Error.Details);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Tool {Tool} failed unexpectedly in session {SessionId}", tool, context.SessionId);
            return Finish(tool, sw, ToolExecutionStatus.Failed, "The operation failed due to an internal error. Nothing was changed. Apologise and offer to retry or escalate.", "TOOL_EXECUTION_FAILED", null, null);
        }
    }

    private ToolResult Finish(string tool, Stopwatch sw, ToolExecutionStatus status, string message, string? code, object? data, IReadOnlyList<string>? details)
    {
        sw.Stop();
        context.Record(new ToolCallRecord(tool, status, message, code, sw.ElapsedMilliseconds));
        logger.LogInformation("Tool {Tool} -> {Status} ({ErrorCode}) in {ElapsedMs} ms for session {SessionId}",
            tool, status, code ?? "-", sw.ElapsedMilliseconds, context.SessionId);
        return new ToolResult(tool, status.ToString(), status == ToolExecutionStatus.Succeeded, message, code, data, details);
    }

    private static ServiceResult<T> Failure<T>(ServiceError error) => ServiceResult<T>.Failure(error);

    private static ServiceResult<T> Invalid<T>(string message) => ServiceResult<T>.Failure(ErrorCodes.ValidationFailed, message);

    private static List<OrderItemRequest> ToRequests(ToolOrderItem[]? items) =>
        (items ?? []).Select(i => new OrderItemRequest(i.ProductId, i.Quantity)).ToList();

    private static CustomerInfoInput? Customer(string? name, string? email, string? phone) =>
        name is null && email is null && phone is null ? null : new CustomerInfoInput(Blank(name), Blank(email), Blank(phone));

    private static string? Blank(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static AddressDto? ToAddress(ToolAddress? a) =>
        a is null ? null : new AddressDto(a.Line1, a.Line2, a.City, a.State, a.PostalCode, string.IsNullOrWhiteSpace(a.Country) ? "India" : a.Country);
}
