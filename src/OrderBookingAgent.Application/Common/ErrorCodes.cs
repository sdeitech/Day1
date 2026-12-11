namespace OrderBookingAgent.Application.Common;

/// <summary>Stable error codes returned by business services, tools and APIs.</summary>
public static class ErrorCodes
{
    public const string ValidationFailed = "VALIDATION_FAILED";
    public const string InvalidQuantity = "INVALID_QUANTITY";
    public const string ProductNotFound = "PRODUCT_NOT_FOUND";
    public const string ProductNotAvailable = "PRODUCT_NOT_AVAILABLE";
    public const string InsufficientStock = "INSUFFICIENT_STOCK";
    public const string TooManyLines = "TOO_MANY_LINES";
    public const string SessionNotFound = "SESSION_NOT_FOUND";
    public const string DraftNotFound = "DRAFT_NOT_FOUND";
    public const string DraftAlreadyExists = "DRAFT_ALREADY_EXISTS";
    public const string OrderNotEditable = "ORDER_NOT_EDITABLE";
    public const string EmptyOrder = "EMPTY_ORDER";
    public const string MissingInformation = "MISSING_INFORMATION";
    public const string SummaryNotPresented = "SUMMARY_NOT_PRESENTED";
    public const string ConfirmationRequired = "CONFIRMATION_REQUIRED";
    public const string VersionMismatch = "VERSION_MISMATCH";
    public const string PriceChanged = "PRICE_CHANGED";
    public const string DuplicateOrder = "DUPLICATE_ORDER";
    public const string ConcurrencyConflict = "CONCURRENCY_CONFLICT";
    public const string OrderNotFound = "ORDER_NOT_FOUND";
    public const string OrderCancelled = "ORDER_CANCELLED";
    public const string InvalidStatusTransition = "INVALID_STATUS_TRANSITION";
    public const string CustomerNotFound = "CUSTOMER_NOT_FOUND";
    public const string AddressNotServiceable = "ADDRESS_NOT_SERVICEABLE";
}
