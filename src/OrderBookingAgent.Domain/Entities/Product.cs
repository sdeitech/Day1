using OrderBookingAgent.Domain.Common;
using OrderBookingAgent.Domain.Enums;

namespace OrderBookingAgent.Domain.Entities;

public class Product
{
    private Product() { }

    public Product(int id, string sku, string name, string description, string category, decimal unitPrice,
        string currency, int availableQuantity, ProductStatus status)
    {
        if (unitPrice < 0) throw new DomainException("INVALID_PRICE", "Unit price cannot be negative.");
        if (availableQuantity < 0) throw new DomainException("INVALID_STOCK", "Available quantity cannot be negative.");

        Id = id;
        Sku = sku;
        Name = name;
        Description = description;
        Category = category;
        UnitPrice = unitPrice;
        Currency = currency;
        AvailableQuantity = availableQuantity;
        Status = status;
    }

    public int Id { get; private set; }
    public string Sku { get; private set; } = string.Empty;
    public string Name { get; private set; } = string.Empty;
    public string Description { get; private set; } = string.Empty;
    public string Category { get; private set; } = string.Empty;
    public decimal UnitPrice { get; private set; }
    public string Currency { get; private set; } = "INR";
    public int AvailableQuantity { get; private set; }
    public ProductStatus Status { get; private set; }

    /// <summary>Optimistic concurrency token; incremented on every stock change.</summary>
    public int StockVersion { get; private set; }

    public bool IsOrderable => Status == ProductStatus.Active;

    public bool HasStock(int quantity) => quantity > 0 && AvailableQuantity >= quantity;

    public void ReserveStock(int quantity)
    {
        if (quantity <= 0) throw new DomainException("INVALID_QUANTITY", "Quantity must be greater than zero.");
        if (!IsOrderable) throw new DomainException("PRODUCT_NOT_AVAILABLE", $"{Name} is not available for ordering.");
        if (AvailableQuantity < quantity)
        {
            throw new DomainException("INSUFFICIENT_STOCK", $"Only {AvailableQuantity} unit(s) of {Name} are available.");
        }

        AvailableQuantity -= quantity;
        StockVersion++;
    }

    public void ReleaseStock(int quantity)
    {
        if (quantity <= 0) throw new DomainException("INVALID_QUANTITY", "Quantity must be greater than zero.");
        AvailableQuantity += quantity;
        StockVersion++;
    }

    public void ChangePrice(decimal newPrice)
    {
        if (newPrice < 0) throw new DomainException("INVALID_PRICE", "Unit price cannot be negative.");
        UnitPrice = newPrice;
    }

    public void ChangeStatus(ProductStatus status) => Status = status;
}
