namespace OrderBookingAgent.Application.DTOs;

public sealed record ProductDto(
    int ProductId,
    string Sku,
    string Name,
    string Description,
    string Category,
    decimal UnitPrice,
    string Currency,
    int AvailableQuantity,
    string Status,
    bool IsOrderable);

public sealed record InventoryCheckDto(
    int ProductId,
    string ProductName,
    int RequestedQuantity,
    int AvailableQuantity,
    bool IsOrderable,
    bool IsAvailable,
    string Message);

public sealed record PriceQuoteDto(
    int ProductId,
    string ProductName,
    string Sku,
    int Quantity,
    decimal UnitPrice,
    decimal DiscountPercent,
    decimal LineDiscount,
    decimal LineTotal,
    string Currency);

public sealed record OrderItemRequest(int ProductId, int Quantity);

public sealed record AddressDto(
    string Line1,
    string? Line2,
    string City,
    string State,
    string PostalCode,
    string Country = "India");

public sealed record CustomerInfoInput(string? Name, string? Email, string? Phone);

public sealed record CustomerDetailsDto(
    Guid CustomerId,
    string CustomerCode,
    string FullName,
    string Email,
    string Phone,
    AddressDto? DefaultAddress);

public sealed record AddressValidationResultDto(bool IsValid, AddressDto? NormalizedAddress, IReadOnlyList<string> Errors);

public sealed record OrderLineDto(
    int ProductId,
    string Sku,
    string ProductName,
    decimal UnitPrice,
    int Quantity,
    decimal DiscountPercent,
    decimal LineDiscount,
    decimal LineTotal);

public sealed record PriceBreakdownDto(
    IReadOnlyList<OrderLineDto> Lines,
    decimal Subtotal,
    decimal LineDiscounts,
    decimal OrderDiscount,
    decimal DiscountTotal,
    decimal TaxableAmount,
    decimal TaxRatePercent,
    decimal TaxAmount,
    decimal DeliveryCharge,
    decimal GrandTotal,
    string Currency,
    IReadOnlyList<string> AppliedRules);

public sealed record OrderSummaryDto(
    Guid OrderId,
    string? OrderNumber,
    string Status,
    int Version,
    string? CustomerName,
    string? CustomerEmail,
    string? CustomerPhone,
    AddressDto? DeliveryAddress,
    IReadOnlyList<OrderLineDto> Lines,
    decimal Subtotal,
    decimal DiscountTotal,
    decimal TaxAmount,
    decimal DeliveryCharge,
    decimal GrandTotal,
    string Currency,
    IReadOnlyList<string> MissingFields,
    DateTime CreatedAtUtc,
    DateTime? ConfirmedAtUtc,
    string? CancellationReason);

public sealed record DraftOrderResultDto(
    OrderSummaryDto Summary,
    IReadOnlyList<string> MissingFields,
    bool IsComplete,
    bool AwaitingConfirmation,
    string NextStep);

public enum ConfirmationChannel
{
    /// <summary>The ConfirmOrder agent tool, allowed only with a backend-recorded customer approval.</summary>
    AgentTool,

    /// <summary>The customer clicked "Confirm Order" (POST /api/agent/session/{id}/confirm).</summary>
    CustomerAction
}

public sealed record ConfirmOrderCommand(
    string SessionId,
    ConfirmationChannel Channel,
    Guid? OrderId = null,
    int? ExpectedVersion = null,
    string? IdempotencyKey = null);

public sealed record ConfirmOrderResultDto(
    Guid OrderId,
    string OrderNumber,
    string Status,
    decimal GrandTotal,
    string Currency,
    bool WasAlreadyConfirmed,
    OrderSummaryDto Summary);

public sealed record OrderStatusDto(
    Guid OrderId,
    string? OrderNumber,
    string Status,
    decimal GrandTotal,
    string Currency,
    DateTime UpdatedAtUtc,
    string? CancellationReason);
