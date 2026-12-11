namespace OrderBookingAgent.Domain.Entities;

/// <summary>
/// A priced order line. Prices are snapshotted from the catalog by the deterministic pricing service and
/// revalidated against the live catalog before booking.
/// </summary>
public class OrderLine
{
    private OrderLine() { }

    public OrderLine(Guid id, int productId, string sku, string productName, decimal unitPrice, int quantity,
        decimal discountPercent, decimal lineDiscount, decimal lineTotal)
    {
        Id = id;
        ProductId = productId;
        Sku = sku;
        ProductName = productName;
        UnitPrice = unitPrice;
        Quantity = quantity;
        DiscountPercent = discountPercent;
        LineDiscount = lineDiscount;
        LineTotal = lineTotal;
    }

    public Guid Id { get; private set; }
    public Guid OrderId { get; private set; }
    public int ProductId { get; private set; }
    public string Sku { get; private set; } = string.Empty;
    public string ProductName { get; private set; } = string.Empty;
    public decimal UnitPrice { get; private set; }
    public int Quantity { get; private set; }
    public decimal DiscountPercent { get; private set; }
    public decimal LineDiscount { get; private set; }
    public decimal LineTotal { get; private set; }

    public decimal GrossAmount => UnitPrice * Quantity;
}
