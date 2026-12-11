using System.Text.Json.Nodes;
using BookingAgent.Abstractions;

namespace BookingAgent.Providers;

public class FlowerProvider(InMemoryBookingStore store) : IBookingProvider
{
    private static readonly Dictionary<string, decimal> Catalog = new()
    {
        ["Red Roses (12)"] = 34.99m,
        ["Spring Tulips (10)"] = 24.50m,
        ["Sunflower Bouquet"] = 29.00m,
        ["Mixed Lilies"] = 39.00m,
    };

    public string Name => "Flowers";

    public string SystemPrompt => """
        You help customers order flowers for delivery.
        Collect: product, delivery date, delivery address, and an optional gift message.
        Only offer products returned by search. State the price before asking for confirmation.
        Do not invent discounts or delivery promises.
        """;

    public JsonObject SearchSchema => JsonNode.Parse("""
        {"type":"object","properties":{
          "keyword":{"type":"string","description":"e.g. roses, tulips, birthday"},
          "delivery_date":{"type":"string","description":"YYYY-MM-DD"}},
         "required":["delivery_date"]}
        """)!.AsObject();

    public JsonObject BookingSchema => JsonNode.Parse("""
        {"type":"object","properties":{
          "product":{"type":"string"},
          "delivery_date":{"type":"string","description":"YYYY-MM-DD"},
          "address":{"type":"string"},
          "message":{"type":"string","description":"Optional gift message"}},
         "required":["product","delivery_date","address"]}
        """)!.AsObject();

    private static string Key(JsonObject d) => $"{d["product"]}|{d["delivery_date"]}|{d["address"]}";

    public Task<string> SearchAsync(JsonObject c, UserContext user, CancellationToken ct)
    {
        var kw = c["keyword"]?.ToString() ?? "";
        var items = Catalog.Where(p => kw == "" || p.Key.Contains(kw, StringComparison.OrdinalIgnoreCase))
                           .Select(p => $"{p.Key} - ${p.Value}");
        var list = string.Join("\n", items);
        return Task.FromResult(list == "" ? "No matching products." : list);
    }

    public Task<ValidationResult> ValidateAsync(JsonObject d, UserContext user, CancellationToken ct)
    {
        var product = d["product"]?.ToString() ?? "";
        if (!Catalog.TryGetValue(product, out var price))
            return Task.FromResult(new ValidationResult(false, "Unknown product. Use a product from search results."));
        if (!DateOnly.TryParse(d["delivery_date"]?.ToString(), out var date) || date <= DateOnly.FromDateTime(DateTime.Today))
            return Task.FromResult(new ValidationResult(false, "Delivery date must be in the future."));
        if (string.IsNullOrWhiteSpace(d["address"]?.ToString()))
            return Task.FromResult(new ValidationResult(false, "Delivery address is required."));
        return Task.FromResult(new ValidationResult(true,
            $"{product} (${price}) delivered on {date:yyyy-MM-dd} to {d["address"]}. Message: {d["message"] ?? "none"}."));
    }

    public Task<BookingResult> CreateAsync(JsonObject d, UserContext user, string idemKey, CancellationToken ct) =>
        Task.FromResult(store.Create(user.UserId, idemKey, $"{Key(d)} ({d["message"]})", Key(d)));

    public Task<string> GetAsync(string id, UserContext user, CancellationToken ct)
    {
        var b = store.GetOwned(id, user.UserId);
        return Task.FromResult(b is null ? "Order not found." : $"{b.Id}: {b.Description}{(b.Cancelled ? " (cancelled)" : "")}");
    }

    public Task<BookingResult> CancelAsync(string id, UserContext user, CancellationToken ct)
    {
        var b = store.GetOwned(id, user.UserId);
        if (b is null) return Task.FromResult(new BookingResult(false, id, "Order not found."));
        var resource = b.Description.Split(" (")[0];
        return Task.FromResult(store.Cancel(id, user.UserId, resource)
            ? new BookingResult(true, id, "Order cancelled.")
            : new BookingResult(false, id, "Could not cancel (already cancelled?)."));
    }
}
