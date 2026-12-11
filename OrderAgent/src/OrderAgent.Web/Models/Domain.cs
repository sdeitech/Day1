namespace OrderAgent.Web.Models;

public record Product(string Sku, string Name, decimal Price, int Stock);

public record OrderLine(string Sku, string Name, int Quantity, decimal UnitPrice)
{
    public decimal LineTotal => Quantity * UnitPrice;
}

public enum OrderStatus { Placed, Packed, Shipped, Delivered, Cancelled }

public class Order
{
    public required string OrderId { get; init; }
    public required string CustomerId { get; init; }
    public required List<OrderLine> Lines { get; init; }
    public required string ShippingAddress { get; init; }
    public OrderStatus Status { get; set; } = OrderStatus.Placed;
    public DateTime CreatedAtUtc { get; init; } = DateTime.UtcNow;
    public decimal Total => Lines.Sum(l => l.LineTotal);
}

/// <summary>A business-rule failure (bad SKU, low stock, can't cancel...). The message is safe to show users.</summary>
public class OrderRuleException(string message) : Exception(message);
