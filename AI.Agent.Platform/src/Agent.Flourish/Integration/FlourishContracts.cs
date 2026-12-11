namespace Agent.Flourish.Integration;

// PROPOSED integration contracts. The Flourish business rules and API have NOT been provided yet;
// these contracts are assumptions documented in docs/04-API-Gap-Analysis.md.

public sealed record VariantDto(string Id, string Name, decimal Price, string Currency);
public sealed record ProductDto(string Id, string Name, string Description, string Category, string? ImageUrl, IReadOnlyList<VariantDto> Variants);
public sealed record InventoryDto(string VariantId, int Available);
public sealed record CustomerDto(string Id, string FirstName);
public sealed record CartItemDto(string VariantId, string ProductName, string VariantName, int Quantity, decimal UnitPrice, decimal LineTotal);
public sealed record CartDto(string Id, string CustomerId, int Version, IReadOnlyList<CartItemDto> Items, string Currency);
public sealed record QuoteDto(string CartId, int CartVersion, IReadOnlyList<CartItemDto> Items, decimal Subtotal, decimal Discount, string? DiscountCode,
    string? DiscountMessage, decimal Tax, decimal DeliveryFee, decimal Total, string Currency);
public sealed record AddressRequest(string Line1, string? Line2, string City, string PostalCode, string Country);
public sealed record AddressDto(string Id, string Summary, bool Deliverable, string? Message);
public sealed record DeliveryOptionDto(string Id, string Name, decimal Fee, DateOnly EstimatedDate);
public sealed record CreateOrderRequest(string CustomerId, string CartId, int CartVersion, string AddressId, string DeliveryOptionId, string? DiscountCode, decimal ExpectedTotal);
public sealed record OrderDto(string Id, string CustomerId, string Status, decimal Total, string Currency, IReadOnlyList<CartItemDto> Items,
    string DeliveryOption, DateOnly EstimatedDelivery, DateTime CreatedAt);
public sealed record PaymentSessionDto(string SessionId, string OrderId, string Url, decimal Amount, string Currency, DateTime ExpiresAt, string Status, string TenantId);

public interface IProductService
{
    Task<IReadOnlyList<ProductDto>> SearchProductsAsync(string? query, string? category, CancellationToken ct);
    Task<ProductDto?> GetProductAsync(string productId, CancellationToken ct);
}

public interface IInventoryService
{
    Task<InventoryDto?> GetInventoryAsync(string variantId, CancellationToken ct);
}

public interface ICustomerService
{
    Task<CustomerDto?> VerifyCustomerAsync(string email, string phoneLast4, CancellationToken ct);
}

public interface ICartService
{
    Task<CartDto> CreateCartAsync(string customerId, CancellationToken ct);
    Task<CartDto?> GetCartAsync(string cartId, CancellationToken ct);
    Task<CartDto> SetItemQuantityAsync(string cartId, string variantId, int quantity, CancellationToken ct);
}

public interface IPricingService
{
    /// <summary>Authoritative pricing: subtotal, discounts, tax and delivery come from the business system.</summary>
    Task<QuoteDto> QuoteAsync(string cartId, string? discountCode, string? deliveryOptionId, CancellationToken ct);
}

public interface IDeliveryService
{
    Task<AddressDto> ValidateAddressAsync(string customerId, AddressRequest address, CancellationToken ct);
    Task<IReadOnlyList<DeliveryOptionDto>> GetDeliveryOptionsAsync(string addressId, CancellationToken ct);
}

public interface IOrderService
{
    /// <summary>Idempotent order creation; re-validates stock and price atomically.</summary>
    Task<OrderDto> CreateOrderAsync(CreateOrderRequest request, string idempotencyKey, CancellationToken ct);
    Task<OrderDto?> GetOrderAsync(string orderId, CancellationToken ct);
    Task<OrderDto> CancelOrderAsync(string orderId, string reason, string idempotencyKey, CancellationToken ct);
    Task<OrderDto?> FindByIdempotencyKeyAsync(string idempotencyKey, CancellationToken ct);
    Task<OrderDto> MarkPaidAsync(string orderId, string paymentReference, CancellationToken ct);
}

public interface IPaymentService
{
    /// <summary>Creates a hosted payment session. Card data is never handled by the platform.</summary>
    Task<PaymentSessionDto> CreatePaymentSessionAsync(string orderId, string tenantId, CancellationToken ct);
    Task<PaymentSessionDto?> GetPaymentSessionAsync(string sessionId, CancellationToken ct);
    Task<PaymentSessionDto> SetPaymentSessionStatusAsync(string sessionId, string status, CancellationToken ct);
}

public interface IFlourishApiClient : IProductService, IInventoryService, ICustomerService, ICartService, IPricingService, IDeliveryService, IOrderService, IPaymentService
{
    bool IsMock { get; }
    string BaseUrl { get; }
}

public sealed class FlourishOptions
{
    public const string Section = "Agents:Flourish";
    public string Mode { get; set; } = "Mock";
    public string BaseUrl { get; set; } = "mock://flourish";
    /// <summary>When true, orders are created as pending_payment and paid through a hosted payment page.</summary>
    public bool PaymentRequired { get; set; } = true;
    /// <summary>Public base URL of this API, used for the mock hosted payment page.</summary>
    public string PaymentPageBaseUrl { get; set; } = "http://localhost:5080";
    /// <summary>HMAC secret for payment webhooks. Must come from secrets/Key Vault outside development.</summary>
    public string? WebhookSecret { get; set; }
    public int MaxQuantityPerItem { get; set; } = 20;
}
