using BookingAgent.Domain.Common;
using BookingAgent.Domain.Enums;

namespace BookingAgent.Domain.Entities;

/// <summary>A menu item (Food, belongs to a restaurant) or a retail product.</summary>
public class CatalogItem : BaseEntity
{
    public CatalogItemKind Kind { get; set; }
    public Guid? RestaurantId { get; set; }
    public Restaurant? Restaurant { get; set; }
    public string Name { get; set; } = default!;
    public string Category { get; set; } = "General";
    public string? Description { get; set; }
    public decimal UnitPrice { get; set; }
    /// <summary>Null = not stock tracked (e.g. made to order food).</summary>
    public int? StockQuantity { get; set; }
    public int MaxPerOrder { get; set; } = 20;
    public bool IsAvailable { get; set; } = true;
    public List<CatalogItemOption> Options { get; set; } = new();
}

public class CatalogItemOption : BaseEntity
{
    public Guid CatalogItemId { get; set; }
    public CatalogItem? CatalogItem { get; set; }
    public string Name { get; set; } = default!;
    public OptionKind Kind { get; set; }
    public decimal PriceDelta { get; set; }
    public bool IsAvailable { get; set; } = true;
}

public class Order : BaseEntity
{
    public string Reference { get; set; } = default!;
    public Guid UserId { get; set; }
    public CatalogItemKind Kind { get; set; }
    public Guid? RestaurantId { get; set; }
    public Restaurant? Restaurant { get; set; }
    public OrderStatus Status { get; set; } = OrderStatus.Confirmed;
    public FulfillmentType Fulfillment { get; set; }
    public string? DeliveryAddress { get; set; }
    public string? DeliveryPostalCode { get; set; }
    public DateTime? ScheduledForUtc { get; set; }
    public DateTime? EstimatedReadyUtc { get; set; }
    public PaymentMethod PaymentMethod { get; set; }
    public PaymentStatus PaymentStatus { get; set; }
    public string? PaymentReference { get; set; }
    public decimal Subtotal { get; set; }
    public decimal Discount { get; set; }
    public decimal DeliveryFee { get; set; }
    public decimal Tax { get; set; }
    public decimal Total { get; set; }
    public string Currency { get; set; } = "USD";
    public string? SpecialInstructions { get; set; }
    public List<OrderItem> Items { get; set; } = new();
}

public class OrderItem : BaseEntity
{
    public Guid OrderId { get; set; }
    public Order? Order { get; set; }
    public Guid CatalogItemId { get; set; }
    public string Name { get; set; } = default!;
    public decimal UnitPrice { get; set; }
    public int Quantity { get; set; }
    /// <summary>Snapshot of chosen options, e.g. "Large, Extra cheese".</summary>
    public string? OptionsText { get; set; }
    public decimal LineTotal { get; set; }
}
