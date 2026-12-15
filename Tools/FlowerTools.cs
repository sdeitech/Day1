using System.Text.Json;
using ClinicFlowerAgent.Services;

namespace ClinicFlowerAgent.Tools;

public sealed class FlowerTools(FlowerService flowers)
{
    public object ListFlowers(JsonElement args)
    {
        decimal? maxPrice = null;
        if (args.TryGetProperty("maxPrice", out var p) && p.ValueKind == JsonValueKind.Number)
            maxPrice = p.GetDecimal();
        return flowers.GetProducts(maxPrice);
    }

    public object PlaceOrder(string productId, string customerName, int quantity, string deliveryAddress) =>
        flowers.PlaceOrder(productId, customerName, quantity, deliveryAddress);
}
