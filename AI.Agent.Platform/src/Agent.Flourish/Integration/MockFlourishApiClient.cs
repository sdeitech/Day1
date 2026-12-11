using Agent.Application.Abstractions;
using Microsoft.Extensions.Options;

namespace Agent.Flourish.Integration;

/// <summary>
/// MOCK Flourish commerce system with SYNTHETIC catalogue, customers, carts, pricing, delivery, orders and
/// a simulated hosted payment provider. Behaves as the authoritative system (prices, tax, stock, atomic
/// stock reservation, idempotent order creation). In-memory; resets on restart; disabled in Production.
/// </summary>
public sealed class MockFlourishApiClient(TimeProvider time, IOptions<FlourishOptions> options) : IFlourishApiClient
{
    private const string Currency = "USD";
    private const decimal TaxRate = 0.08m;
    private readonly object _gate = new();
    private readonly FlourishOptions _options = options.Value;

    private static readonly ProductDto[] Products =
    [
        new("prod-rose-bouquet", "Classic Rose Bouquet (Demo)", "A dozen long-stem roses hand-tied with seasonal greenery.", "bouquets", null,
            [new("var-rose-red-12", "Red, 12 stems", 49.00m, Currency), new("var-rose-pink-12", "Pink, 12 stems", 49.00m, Currency), new("var-rose-red-24", "Red, 24 stems", 89.00m, Currency)]),
        new("prod-spring-mix", "Spring Garden Mix (Demo)", "Tulips, daffodils and ranunculus in a bright seasonal mix.", "bouquets", null,
            [new("var-spring-std", "Standard", 39.00m, Currency), new("var-spring-deluxe", "Deluxe", 59.00m, Currency)]),
        new("prod-orchid", "White Phalaenopsis Orchid (Demo)", "Elegant potted orchid in a ceramic pot. Long-lasting.", "plants", null,
            [new("var-orchid-single", "Single stem", 45.00m, Currency), new("var-orchid-double", "Double stem", 65.00m, Currency)]),
        new("prod-monstera", "Monstera Deliciosa (Demo)", "Easy-care tropical houseplant, 60–70 cm tall.", "plants", null,
            [new("var-monstera-m", "Medium", 55.00m, Currency), new("var-monstera-l", "Large", 85.00m, Currency)]),
        new("prod-succulent-box", "Succulent Trio Gift Box (Demo)", "Three assorted succulents in recycled pots.", "gifts", null,
            [new("var-succulent-trio", "Trio", 29.00m, Currency)]),
        new("prod-vase", "Glass Vase (Demo)", "Clear hand-blown glass vase, 25 cm.", "accessories", null,
            [new("var-vase-25", "25 cm", 19.00m, Currency)]),
    ];

    private readonly Dictionary<string, int> _stock = new()
    {
        ["var-rose-red-12"] = 25, ["var-rose-pink-12"] = 8, ["var-rose-red-24"] = 3, ["var-spring-std"] = 15, ["var-spring-deluxe"] = 0,
        ["var-orchid-single"] = 10, ["var-orchid-double"] = 4, ["var-monstera-m"] = 6, ["var-monstera-l"] = 1, ["var-succulent-trio"] = 30, ["var-vase-25"] = 12,
    };

    private static readonly (string Id, string FirstName, string Email, string Phone)[] Customers =
    [
        ("cust-2001", "Taylor", "taylor@example.com", "+1-555-020-4321"),
        ("cust-2002", "Casey", "casey@example.com", "+1-555-020-8765"),
    ];

    private readonly Dictionary<string, Cart> _carts = new();
    private readonly Dictionary<string, (string CustomerId, AddressDto Address)> _addresses = new();
    private readonly Dictionary<string, OrderDto> _orders = new();
    private readonly Dictionary<string, string> _idempotency = new();
    private readonly Dictionary<string, PaymentSessionDto> _payments = new();

    public bool IsMock => true;
    public string BaseUrl => _options.BaseUrl;

    // ---------------- Catalogue & inventory ----------------

    public Task<IReadOnlyList<ProductDto>> SearchProductsAsync(string? query, string? category, CancellationToken ct)
    {
        var terms = (query ?? string.Empty).ToLowerInvariant().Split(' ', StringSplitOptions.RemoveEmptyEntries)
            .Select(t => t.TrimEnd('s')).Where(t => t.Length > 2).ToArray();
        var result = Products.Where(p =>
            (string.IsNullOrWhiteSpace(category) || p.Category.Equals(category.Trim(), StringComparison.OrdinalIgnoreCase))
            && (terms.Length == 0 || terms.Any(t => $"{p.Name} {p.Description} {p.Category} {string.Join(' ', p.Variants.Select(v => v.Name))}".Contains(t, StringComparison.OrdinalIgnoreCase))));
        return Task.FromResult<IReadOnlyList<ProductDto>>([.. result]);
    }

    public Task<ProductDto?> GetProductAsync(string productId, CancellationToken ct) =>
        Task.FromResult(Products.FirstOrDefault(p => p.Id == productId));

    public Task<InventoryDto?> GetInventoryAsync(string variantId, CancellationToken ct)
    {
        lock (_gate) return Task.FromResult(_stock.TryGetValue(variantId, out var qty) ? new InventoryDto(variantId, qty) : null);
    }

    // ---------------- Customers ----------------

    public Task<CustomerDto?> VerifyCustomerAsync(string email, string phoneLast4, CancellationToken ct)
    {
        var match = Customers.FirstOrDefault(c => c.Email.Equals(email.Trim(), StringComparison.OrdinalIgnoreCase)
                                                  && phoneLast4.Length == 4 && Digits(c.Phone).EndsWith(phoneLast4, StringComparison.Ordinal));
        return Task.FromResult(match.Id is null ? null : new CustomerDto(match.Id, match.FirstName));
    }

    // ---------------- Cart ----------------

    public Task<CartDto> CreateCartAsync(string customerId, CancellationToken ct)
    {
        lock (_gate)
        {
            var cart = new Cart($"cart-{Guid.NewGuid().ToString("N")[..10]}", customerId);
            _carts[cart.Id] = cart;
            return Task.FromResult(ToDto(cart));
        }
    }

    public Task<CartDto?> GetCartAsync(string cartId, CancellationToken ct)
    {
        lock (_gate) return Task.FromResult(_carts.TryGetValue(cartId, out var c) ? ToDto(c) : null);
    }

    public Task<CartDto> SetItemQuantityAsync(string cartId, string variantId, int quantity, CancellationToken ct)
    {
        lock (_gate)
        {
            var cart = _carts.GetValueOrDefault(cartId) ?? throw new BusinessRuleException("cart_not_found", "Cart not found.");
            if (FindVariant(variantId) is null) throw new BusinessRuleException("variant_not_found", "Unknown product variant.");
            if (quantity < 0 || quantity > _options.MaxQuantityPerItem) throw new BusinessRuleException("invalid_quantity", $"Quantity must be between 1 and {_options.MaxQuantityPerItem}.");
            if (quantity > 0 && _stock.GetValueOrDefault(variantId) < quantity)
                throw new BusinessRuleException("insufficient_stock", $"Only {_stock.GetValueOrDefault(variantId)} in stock.");
            if (quantity == 0) cart.Lines.Remove(variantId); else cart.Lines[variantId] = quantity;
            cart.Version++;
            return Task.FromResult(ToDto(cart));
        }
    }

    // ---------------- Pricing & delivery ----------------

    public Task<QuoteDto> QuoteAsync(string cartId, string? discountCode, string? deliveryOptionId, CancellationToken ct)
    {
        lock (_gate)
        {
            var cart = _carts.GetValueOrDefault(cartId) ?? throw new BusinessRuleException("cart_not_found", "Cart not found.");
            var dto = ToDto(cart);
            var subtotal = dto.Items.Sum(i => i.LineTotal);
            decimal discount = 0;
            string? appliedCode = null, discountMessage = null;
            var deliveryFee = deliveryOptionId is null ? 0 : DeliveryFee(deliveryOptionId);

            switch (discountCode?.Trim().ToUpperInvariant())
            {
                case null or "": break;
                case "WELCOME10": discount = Math.Round(subtotal * 0.10m, 2); appliedCode = "WELCOME10"; discountMessage = "10% welcome discount applied."; break;
                case "FREESHIP": discount = deliveryFee; appliedCode = "FREESHIP"; discountMessage = "Free delivery applied."; break;
                default: discountMessage = "Discount code is not valid."; break;
            }
            var tax = Math.Round((subtotal - (appliedCode == "WELCOME10" ? discount : 0)) * TaxRate, 2);
            var total = subtotal - discount + tax + deliveryFee;
            return Task.FromResult(new QuoteDto(cart.Id, cart.Version, dto.Items, subtotal, discount, appliedCode, discountMessage, tax, deliveryFee, total, Currency));
        }
    }

    public Task<AddressDto> ValidateAddressAsync(string customerId, AddressRequest address, CancellationToken ct)
    {
        var postal = address.PostalCode.Trim();
        var isUs = address.Country.Trim().ToUpperInvariant() is "US" or "USA" or "UNITED STATES";
        var valid = isUs && postal.Length == 5 && postal.All(char.IsDigit) && !string.IsNullOrWhiteSpace(address.Line1) && !string.IsNullOrWhiteSpace(address.City);
        var deliverable = valid && !postal.StartsWith("99", StringComparison.Ordinal);
        var message = !valid ? "Address could not be validated (US addresses with a 5-digit ZIP only in this demo)."
            : !deliverable ? "Sorry, we don't deliver to this area yet." : null;
        var dto = new AddressDto($"addr-{Guid.NewGuid().ToString("N")[..10]}", $"{address.Line1}, {address.City} {postal}", deliverable, message);
        lock (_gate) _addresses[dto.Id] = (customerId, dto);
        return Task.FromResult(dto);
    }

    public Task<IReadOnlyList<DeliveryOptionDto>> GetDeliveryOptionsAsync(string addressId, CancellationToken ct)
    {
        lock (_gate)
        {
            if (!_addresses.TryGetValue(addressId, out var a) || !a.Address.Deliverable)
                throw new BusinessRuleException("address_not_deliverable", "The delivery address is not valid or not deliverable.");
        }
        var today = DateOnly.FromDateTime(time.GetUtcNow().UtcDateTime);
        return Task.FromResult<IReadOnlyList<DeliveryOptionDto>>(
        [
            new("standard", "Standard delivery (3–4 days)", DeliveryFee("standard"), today.AddDays(4)),
            new("express", "Express delivery (next day)", DeliveryFee("express"), today.AddDays(1)),
            new("pickup", "Store pickup (free, same day)", DeliveryFee("pickup"), today),
        ]);
    }

    // ---------------- Orders ----------------

    public Task<OrderDto> CreateOrderAsync(CreateOrderRequest request, string idempotencyKey, CancellationToken ct)
    {
        lock (_gate)
        {
            if (_idempotency.TryGetValue(idempotencyKey, out var existing)) return Task.FromResult(_orders[existing]);
            var cart = _carts.GetValueOrDefault(request.CartId) ?? throw new BusinessRuleException("cart_not_found", "Cart not found.");
            if (cart.CustomerId != request.CustomerId) throw new BusinessRuleException("cart_owner_mismatch", "Cart does not belong to this customer.");
            if (cart.Version != request.CartVersion) throw new BusinessRuleException("cart_changed", "The cart changed after the summary was shown.");
            if (cart.Lines.Count == 0) throw new BusinessRuleException("cart_empty", "The cart is empty.");
            if (!_addresses.TryGetValue(request.AddressId, out var address) || address.CustomerId != request.CustomerId || !address.Address.Deliverable)
                throw new BusinessRuleException("address_invalid", "Delivery address is not valid.");
            foreach (var (variantId, qty) in cart.Lines)
                if (_stock.GetValueOrDefault(variantId) < qty)
                    throw new BusinessRuleException("insufficient_stock", $"{FindVariant(variantId)?.Product.Name} is no longer available in that quantity.");

            var quote = QuoteAsync(request.CartId, request.DiscountCode, request.DeliveryOptionId, ct).Result;
            if (quote.Total != request.ExpectedTotal) throw new BusinessRuleException("price_changed", "The total changed. Please review the updated summary.");

            foreach (var (variantId, qty) in cart.Lines) _stock[variantId] -= qty; // atomic reservation
            var option = request.DeliveryOptionId;
            var order = new OrderDto($"ORD-{Guid.NewGuid().ToString("N")[..8].ToUpperInvariant()}", request.CustomerId,
                _options.PaymentRequired ? "pending_payment" : "confirmed", quote.Total, Currency, quote.Items,
                option, DateOnly.FromDateTime(time.GetUtcNow().UtcDateTime).AddDays(option == "express" ? 1 : option == "pickup" ? 0 : 4), time.GetUtcNow().UtcDateTime);
            _orders[order.Id] = order;
            _idempotency[idempotencyKey] = order.Id;
            _carts.Remove(cart.Id); // cart is converted to an order
            return Task.FromResult(order);
        }
    }

    public Task<OrderDto?> GetOrderAsync(string orderId, CancellationToken ct)
    {
        lock (_gate) return Task.FromResult(_orders.GetValueOrDefault(orderId));
    }

    public Task<OrderDto> CancelOrderAsync(string orderId, string reason, string idempotencyKey, CancellationToken ct)
    {
        lock (_gate)
        {
            if (_idempotency.TryGetValue(idempotencyKey, out var existing)) return Task.FromResult(_orders[existing]);
            var order = _orders.GetValueOrDefault(orderId) ?? throw new BusinessRuleException("order_not_found", "Order not found.");
            if (order.Status is not ("pending_payment" or "confirmed" or "paid"))
                throw new BusinessRuleException("order_not_cancellable", $"Orders with status '{order.Status}' cannot be cancelled.");
            foreach (var item in order.Items) _stock[item.VariantId] = _stock.GetValueOrDefault(item.VariantId) + item.Quantity; // compensation
            var cancelled = order with { Status = order.Status == "paid" ? "cancelled_refund_pending" : "cancelled" };
            _orders[orderId] = cancelled;
            _idempotency[idempotencyKey] = orderId;
            return Task.FromResult(cancelled);
        }
    }

    public Task<OrderDto?> FindByIdempotencyKeyAsync(string idempotencyKey, CancellationToken ct)
    {
        lock (_gate) return Task.FromResult(_idempotency.TryGetValue(idempotencyKey, out var id) ? _orders[id] : null);
    }

    public Task<OrderDto> MarkPaidAsync(string orderId, string paymentReference, CancellationToken ct)
    {
        lock (_gate)
        {
            var order = _orders.GetValueOrDefault(orderId) ?? throw new BusinessRuleException("order_not_found", "Order not found.");
            if (order.Status == "pending_payment") _orders[orderId] = order = order with { Status = "paid" };
            return Task.FromResult(order);
        }
    }

    // ---------------- Hosted payments (simulated provider) ----------------

    public Task<PaymentSessionDto> CreatePaymentSessionAsync(string orderId, string tenantId, CancellationToken ct)
    {
        lock (_gate)
        {
            var order = _orders.GetValueOrDefault(orderId) ?? throw new BusinessRuleException("order_not_found", "Order not found.");
            if (order.Status != "pending_payment") throw new BusinessRuleException("payment_not_required", $"Order status is {order.Status}.");
            var id = $"PAY-{Guid.NewGuid().ToString("N")[..10].ToUpperInvariant()}";
            var session = new PaymentSessionDto(id, orderId, $"{_options.PaymentPageBaseUrl.TrimEnd('/')}/mock-payments/{id}", order.Total, order.Currency,
                time.GetUtcNow().UtcDateTime.AddMinutes(30), "open", tenantId);
            _payments[id] = session;
            return Task.FromResult(session);
        }
    }

    public Task<PaymentSessionDto?> GetPaymentSessionAsync(string sessionId, CancellationToken ct)
    {
        lock (_gate) return Task.FromResult(_payments.GetValueOrDefault(sessionId));
    }

    public Task<PaymentSessionDto> SetPaymentSessionStatusAsync(string sessionId, string status, CancellationToken ct)
    {
        lock (_gate)
        {
            var session = _payments.GetValueOrDefault(sessionId) ?? throw new BusinessRuleException("payment_not_found", "Payment session not found.");
            _payments[sessionId] = session = session with { Status = status };
            return Task.FromResult(session);
        }
    }

    // ---------------- Helpers ----------------

    private static decimal DeliveryFee(string optionId) => optionId switch { "express" => 14.99m, "pickup" => 0m, _ => 6.99m };

    private static (ProductDto Product, VariantDto Variant)? FindVariant(string variantId)
    {
        foreach (var p in Products)
            foreach (var v in p.Variants)
                if (v.Id == variantId) return (p, v);
        return null;
    }

    private static CartDto ToDto(Cart cart) => new(cart.Id, cart.CustomerId, cart.Version,
        [.. cart.Lines.Select(l =>
        {
            var (product, variant) = FindVariant(l.Key)!.Value;
            return new CartItemDto(variant.Id, product.Name, variant.Name, l.Value, variant.Price, variant.Price * l.Value);
        })], Currency);

    private static string Digits(string value) => new([.. value.Where(char.IsDigit)]);

    private sealed class Cart(string id, string customerId)
    {
        public string Id { get; } = id;
        public string CustomerId { get; } = customerId;
        public int Version { get; set; } = 1;
        public Dictionary<string, int> Lines { get; } = new();
    }
}
