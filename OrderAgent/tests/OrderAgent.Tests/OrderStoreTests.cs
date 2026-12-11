using OrderAgent.Web.Data;
using OrderAgent.Web.Models;

namespace OrderAgent.Tests;

public class OrderStoreTests
{
    private readonly InMemoryOrderStore _store = new();

    private int Stock(string sku) => _store.SearchProducts(sku).Single().Stock;

    [Fact]
    public void PlaceOrder_DecrementsStock_AndAssignsId()
    {
        var order = _store.PlaceOrder("cust-9", [("SKU-200", 3)], "Somewhere");

        Assert.Equal("ORD-1002", order.OrderId);
        Assert.Equal("CUST-9", order.CustomerId);
        Assert.Equal(3 * 3499m, order.Total);
        Assert.Equal(5, Stock("SKU-200"));
    }

    [Fact]
    public void PlaceOrder_MergesDuplicateSkus_BeforeStockCheck()
    {
        // 3 in stock: 2 + 2 must be rejected even though each line alone fits.
        var ex = Assert.Throws<OrderRuleException>(() =>
            _store.PlaceOrder("CUST-9", [("SKU-300", 2), ("sku-300", 2)], "Somewhere"));
        Assert.Contains("Only 3", ex.Message);
        Assert.Equal(3, Stock("SKU-300"));
    }

    [Theory]
    [InlineData("SKU-400", 1, "Only 0")]      // out of stock
    [InlineData("SKU-999", 1, "Unknown SKU")]
    [InlineData("SKU-100", 0, "at least 1")]
    public void PlaceOrder_RejectsInvalidLines(string sku, int qty, string expected)
    {
        var ex = Assert.Throws<OrderRuleException>(() => _store.PlaceOrder("CUST-9", [(sku, qty)], "Somewhere"));
        Assert.Contains(expected, ex.Message);
    }

    [Fact]
    public void CancelOrder_Restocks()
    {
        var order = _store.PlaceOrder("CUST-9", [("SKU-500", 2)], "Somewhere");
        _store.CancelOrder(order.OrderId);

        Assert.Equal(OrderStatus.Cancelled, _store.GetOrder(order.OrderId)!.Status);
        Assert.Equal(12, Stock("SKU-500"));
    }

    [Fact]
    public void CancelOrder_ShippedOrder_IsRejected()
    {
        var ex = Assert.Throws<OrderRuleException>(() => _store.CancelOrder("ORD-1000"));
        Assert.Contains("Shipped", ex.Message);
    }

    [Fact]
    public void GetOrders_FiltersByCustomer()
    {
        Assert.Equal(2, _store.GetOrders().Count);
        Assert.Equal("ORD-1000", Assert.Single(_store.GetOrders("cust-1")).OrderId);
    }
}
