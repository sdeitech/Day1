namespace OrderBookingAgent.Application.Options;

/// <summary>All deterministic commercial rules. Bound from the "Commerce" configuration section.</summary>
public sealed class CommerceOptions
{
    public const string SectionName = "Commerce";

    public string Currency { get; set; } = "INR";
    public string CurrencySymbol { get; set; } = "₹";

    /// <summary>GST / tax rate applied to the discounted subtotal.</summary>
    public decimal TaxRatePercent { get; set; } = 18m;

    /// <summary>Line-level bulk discount: applies when a single line's quantity is at least this value.</summary>
    public int BulkDiscountMinQuantity { get; set; } = 5;
    public decimal BulkDiscountPercent { get; set; } = 5m;

    /// <summary>Order-level discount: applies when the subtotal after line discounts reaches this amount.</summary>
    public decimal OrderDiscountThreshold { get; set; } = 100000m;
    public decimal OrderDiscountPercent { get; set; } = 3m;

    public decimal FreeDeliveryThreshold { get; set; } = 999m;
    public decimal DeliveryCharge { get; set; } = 99m;

    public int MaxQuantityPerLine { get; set; } = 50;
    public int MaxLinesPerOrder { get; set; } = 20;

    /// <summary>Two booked orders with identical items for the same customer within this window are treated as duplicates.</summary>
    public int DuplicateOrderWindowMinutes { get; set; } = 2;

    /// <summary>How long an explicit customer confirmation stays valid.</summary>
    public int ConfirmationValiditySeconds { get; set; } = 300;

    public string[] ServiceableCountries { get; set; } = ["India"];
}

public sealed class SessionOptions
{
    public const string SectionName = "Sessions";

    public int IdleTimeoutMinutes { get; set; } = 120;
    public int MaxHistoryTurns { get; set; } = 40;
}
