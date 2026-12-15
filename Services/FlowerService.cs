namespace ClinicFlowerAgent.Services;

public sealed class FlowerService
{
    private readonly List<FlowerProduct> _products =
    [
        new("FLW001", "Red Rose Bouquet", 799m, "12 red roses"),
        new("FLW002", "Mixed Seasonal Bouquet", 999m, "Seasonal mixed flowers"),
        new("FLW003", "White Lily Bunch", 1199m, "Elegant white lilies"),
        new("FLW004", "Yellow Gerbera Bouquet", 599m, "Bright yellow gerberas")
    ];
    private readonly List<FlowerOrder> _orders = [];

    public IReadOnlyList<FlowerProduct> GetProducts(decimal? maxPrice = null) =>
        _products.Where(p => maxPrice is null || p.Price <= maxPrice).ToArray();

    public object PlaceOrder(string productId, string customerName, int quantity, string address)
    {
        var product = _products.FirstOrDefault(p => p.Id.Equals(productId, StringComparison.OrdinalIgnoreCase));
        if (product is null) return new { success = false, message = "Flower product not found." };
        if (string.IsNullOrWhiteSpace(customerName) || string.IsNullOrWhiteSpace(address) || quantity < 1)
            return new { success = false, message = "Customer name, delivery address and a quantity greater than zero are required." };

        var order = new FlowerOrder($"ORD{_orders.Count + 5001}", product.Id, customerName, quantity, address, product.Price * quantity);
        _orders.Add(order);
        return new { success = true, orderId = order.Id, product = product.Name, quantity, total = order.Total, currency = "INR", deliveryAddress = address };
    }
}

public sealed record FlowerProduct(string Id, string Name, decimal Price, string Description);
public sealed record FlowerOrder(string Id, string ProductId, string CustomerName, int Quantity, string Address, decimal Total);
