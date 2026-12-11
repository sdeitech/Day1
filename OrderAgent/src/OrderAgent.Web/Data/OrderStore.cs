using OrderAgent.Web.Models;

namespace OrderAgent.Web.Data;

public interface IOrderStore
{
    IReadOnlyList<Product> SearchProducts(string? query);
    Order? GetOrder(string orderId);
    IReadOnlyList<Order> GetOrders(string? customerId = null);
    /// <summary>Prices items against current stock without changing anything.</summary>
    IReadOnlyList<OrderLine> Quote(IEnumerable<(string Sku, int Quantity)> items);
    Order PlaceOrder(string customerId, IEnumerable<(string Sku, int Quantity)> items, string shippingAddress);
    Order CancelOrder(string orderId);
}

/// <summary>
/// Thread-safe in-memory store with demo data. Swap for an EF Core implementation of
/// <see cref="IOrderStore"/> in production; nothing else has to change.
/// </summary>
public class InMemoryOrderStore : IOrderStore
{
    private readonly object _lock = new();
    private readonly Dictionary<string, Product> _products = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, Order> _orders = new(StringComparer.OrdinalIgnoreCase);
    private int _nextOrderNo = 1002;

    public InMemoryOrderStore()
    {
        foreach (var p in new[]
        {
            new Product("SKU-100", "Wireless Mouse", 799m, 25),
            new Product("SKU-200", "Mechanical Keyboard", 3499m, 8),
            new Product("SKU-300", "27-inch Monitor", 15999m, 3),
            new Product("SKU-400", "USB-C Hub", 1299m, 0),
            new Product("SKU-500", "Laptop Stand", 1499m, 12),
            new Product("SKU-600", "Noise Cancelling Headphones", 4999m, 6),
            new Product("SKU-700", "1080p Webcam", 2499m, 10),
        })
        {
            _products[p.Sku] = p;
        }

        Seed("ORD-1000", "CUST-1", "12 MG Road, Indore", OrderStatus.Shipped, -2, ("SKU-100", 2));
        Seed("ORD-1001", "CUST-2", "7 FC Road, Pune", OrderStatus.Placed, -1, ("SKU-500", 1), ("SKU-700", 1));
    }

    private void Seed(string id, string customer, string address, OrderStatus status, int daysAgo,
        params (string Sku, int Qty)[] items)
    {
        _orders[id] = new Order
        {
            OrderId = id,
            CustomerId = customer,
            ShippingAddress = address,
            Status = status,
            CreatedAtUtc = DateTime.UtcNow.AddDays(daysAgo),
            Lines = items.Select(i => new OrderLine(i.Sku, _products[i.Sku].Name, i.Qty, _products[i.Sku].Price)).ToList(),
        };
    }

    public IReadOnlyList<Product> SearchProducts(string? query)
    {
        lock (_lock)
        {
            return _products.Values
                .Where(p => string.IsNullOrWhiteSpace(query)
                            || p.Name.Contains(query, StringComparison.OrdinalIgnoreCase)
                            || p.Sku.Contains(query, StringComparison.OrdinalIgnoreCase))
                .OrderBy(p => p.Sku)
                .ToList();
        }
    }

    public Order? GetOrder(string orderId)
    {
        lock (_lock) return _orders.GetValueOrDefault(orderId.Trim());
    }

    public IReadOnlyList<Order> GetOrders(string? customerId = null)
    {
        lock (_lock)
        {
            return _orders.Values
                .Where(o => string.IsNullOrWhiteSpace(customerId)
                            || o.CustomerId.Equals(customerId.Trim(), StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(o => o.CreatedAtUtc)
                .ToList();
        }
    }

    public IReadOnlyList<OrderLine> Quote(IEnumerable<(string Sku, int Quantity)> items)
    {
        lock (_lock) return PriceUnlocked(items);
    }

    public Order PlaceOrder(string customerId, IEnumerable<(string Sku, int Quantity)> items, string shippingAddress)
    {
        if (string.IsNullOrWhiteSpace(customerId)) throw new OrderRuleException("Customer id is required.");
        if (string.IsNullOrWhiteSpace(shippingAddress)) throw new OrderRuleException("Shipping address is required.");

        lock (_lock)
        {
            // Re-price inside the lock so stock can't change between the check and the write.
            var lines = PriceUnlocked(items);
            foreach (var l in lines)
            {
                var p = _products[l.Sku];
                _products[l.Sku] = p with { Stock = p.Stock - l.Quantity };
            }

            var order = new Order
            {
                OrderId = $"ORD-{_nextOrderNo++}",
                CustomerId = customerId.Trim().ToUpperInvariant(),
                Lines = lines.ToList(),
                ShippingAddress = shippingAddress.Trim(),
            };
            _orders[order.OrderId] = order;
            return order;
        }
    }

    public Order CancelOrder(string orderId)
    {
        lock (_lock)
        {
            var order = _orders.GetValueOrDefault(orderId.Trim())
                        ?? throw new OrderRuleException($"Order '{orderId}' not found.");
            EnsureCancellable(order);

            foreach (var l in order.Lines)
            {
                var p = _products[l.Sku];
                _products[l.Sku] = p with { Stock = p.Stock + l.Quantity };
            }
            order.Status = OrderStatus.Cancelled;
            return order;
        }
    }

    public static void EnsureCancellable(Order order)
    {
        if (order.Status is OrderStatus.Shipped or OrderStatus.Delivered)
            throw new OrderRuleException($"Order {order.OrderId} is already {order.Status} and cannot be cancelled. Offer a return instead.");
        if (order.Status == OrderStatus.Cancelled)
            throw new OrderRuleException($"Order {order.OrderId} is already cancelled.");
    }

    private List<OrderLine> PriceUnlocked(IEnumerable<(string Sku, int Quantity)> items)
    {
        // Merge duplicate SKUs so stock is checked against the combined quantity.
        var merged = items
            .GroupBy(i => i.Sku.Trim(), StringComparer.OrdinalIgnoreCase)
            .Select(g => (Sku: g.Key, Quantity: g.Sum(i => i.Quantity)))
            .ToList();

        if (merged.Count == 0) throw new OrderRuleException("An order needs at least one item.");

        var lines = new List<OrderLine>();
        foreach (var (sku, qty) in merged)
        {
            if (qty <= 0) throw new OrderRuleException($"Quantity for {sku} must be at least 1.");
            var p = _products.GetValueOrDefault(sku) ?? throw new OrderRuleException($"Unknown SKU '{sku}'.");
            if (p.Stock < qty)
                throw new OrderRuleException($"Only {p.Stock} unit(s) of {p.Name} ({p.Sku}) in stock; requested {qty}.");
            lines.Add(new OrderLine(p.Sku, p.Name, qty, p.Price));
        }
        return lines;
    }
}
