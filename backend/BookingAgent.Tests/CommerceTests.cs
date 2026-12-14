using BookingAgent.Application.Common;
using BookingAgent.Application.Contracts;
using BookingAgent.Application.Services;
using BookingAgent.Domain.Enums;
using BookingAgent.Tests.Support;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace BookingAgent.Tests;

public class RestaurantTests
{
    [Fact]
    public async Task Table_reservation_blocks_overlapping_bookings_and_assigns_smallest_fitting_table()
    {
        await using var h = await Harness.CreateAsync();
        var rid = await h.RestaurantIdAsync("Olive & Fire");
        var start = h.Local(h.Tuesday, 19);
        await using var s = h.Scope();
        var svc = s.ServiceProvider.GetRequiredService<ReservationService>();

        var a = await svc.BookAsync(h.Alice, new ReservationRequest(rid, start, 2, null), default);
        a.IsSuccess.Should().BeTrue(a.Error?.Message);
        a.Value!.TableLabel.Should().Be("T1");
        a.Value.Reference.Should().StartWith("RSV-");

        // overlapping start (+60 min) for 2 guests: T1 busy -> T2
        var b = await svc.BookAsync(h.Bob, new ReservationRequest(rid, start.AddMinutes(60), 2, null), default);
        b.Value!.TableLabel.Should().Be("T2");

        var avail = await s.ServiceProvider.GetRequiredService<AvailabilityService>().GetTablesAsync(rid, h.Tuesday, 2, new SlotFilter(After: new TimeOnly(19, 0), Before: new TimeOnly(19, 30)), 10, default);
        avail.Value!.Slots.Single().TableLabel.Should().Be("T3"); // T1, T2 both taken at 19:00
    }

    [Fact]
    public async Task Reservation_rules_capacity_hours_and_past()
    {
        await using var h = await Harness.CreateAsync();
        var rid = await h.RestaurantIdAsync("Olive & Fire");
        await using var s = h.Scope();
        var svc = s.ServiceProvider.GetRequiredService<ReservationService>();
        (await svc.BookAsync(h.Alice, new ReservationRequest(rid, h.Local(h.Tuesday, 19), 12, null), default)).Error!.Issues.Should().Contain(i => i.Code == "CAPACITY");
        (await svc.BookAsync(h.Alice, new ReservationRequest(rid, h.Local(h.Tuesday, 3), 2, null), default)).Error!.Issues.Should().Contain(i => i.Code == "OUTSIDE_HOURS");
        (await svc.BookAsync(h.Alice, new ReservationRequest(rid, h.Local(new DateOnly(2030, 1, 1), 19), 2, null), default)).Error!.Issues.Should().Contain(i => i.Code == "PAST_DATE");
        (await svc.BookAsync(h.Alice, new ReservationRequest(rid, h.Local(h.Tuesday, 19, 10), 2, null), default)).Error!.Issues.Should().Contain(i => i.Code == "NOT_A_SLOT");
    }

    [Fact]
    public async Task Cancelling_reservation_frees_the_table()
    {
        await using var h = await Harness.CreateAsync();
        var rid = await h.RestaurantIdAsync("Sakura Sushi");
        var start = h.Local(h.Tuesday, 20);
        await using var s = h.Scope();
        var svc = s.ServiceProvider.GetRequiredService<ReservationService>();
        var a = await svc.BookAsync(h.Alice, new ReservationRequest(rid, start, 2, null), default);
        (await svc.CancelAsync(h.Bob, a.Value!.Id, default)).Error!.Code.Should().Be(ErrorCodes.NotFound);
        (await svc.CancelAsync(h.Alice, a.Value.Id, default)).IsSuccess.Should().BeTrue();
        (await svc.BookAsync(h.Bob, new ReservationRequest(rid, start, 2, null), default)).Value!.TableLabel.Should().Be("S1");
    }
}

public class OrderTests
{
    private static OrderRequest Food(Guid restaurant, IEnumerable<OrderLineRequest> lines, FulfillmentType f = FulfillmentType.Delivery,
        PaymentMethod pay = PaymentMethod.CashOnDelivery, string? scheduled = "2030-01-15T19:00") =>
        new(CatalogItemKind.Food, restaurant, lines.ToList(), f, f == FulfillmentType.Delivery ? "200 Park Ave" : null,
            f == FulfillmentType.Delivery ? "10001" : null, scheduled, pay, null);

    [Fact]
    public async Task Multi_item_food_order_totals_are_computed_by_backend()
    {
        await using var h = await Harness.CreateAsync();
        var rid = await h.RestaurantIdAsync("Olive & Fire");
        var pizza = await h.ItemAsync("Margherita Pizza");
        var tiramisu = await h.ItemAsync("Tiramisu");
        var large = pizza.Options.Single(o => o.Name == "Large").Id;
        await using var s = h.Scope();
        var q = await s.ServiceProvider.GetRequiredService<OrderService>().QuoteAsync(
            Food(rid, new[] { new OrderLineRequest(pizza.Id, 2, new[] { large }), new OrderLineRequest(tiramisu.Id, 1) }), default);

        q.IsSuccess.Should().BeTrue(q.Error?.Message);
        var quote = q.Value!.Quote;
        quote.Subtotal.Should().Be(40.50m);   // 2 x (12.50 + 4.00) + 7.50
        quote.Discount.Should().Be(0m);       // below 60 threshold
        quote.DeliveryFee.Should().Be(3.99m);
        quote.Tax.Should().Be(3.24m);         // 8% of 40.50
        quote.Total.Should().Be(47.73m);
    }

    [Fact]
    public async Task Discount_applies_above_threshold()
    {
        await using var h = await Harness.CreateAsync();
        var rid = await h.RestaurantIdAsync("Olive & Fire");
        var carbonara = await h.ItemAsync("Spaghetti Carbonara");
        await using var s = h.Scope();
        var q = await s.ServiceProvider.GetRequiredService<OrderService>().QuoteAsync(Food(rid, new[] { new OrderLineRequest(carbonara.Id, 4) }), default);
        q.Value!.Quote.Subtotal.Should().Be(60m);
        q.Value.Quote.Discount.Should().Be(6m);
        q.Value.Quote.Tax.Should().Be(4.32m);     // 8% of 54
        q.Value.Quote.Total.Should().Be(62.31m);  // 54 + 3.99 + 4.32
    }

    [Fact]
    public async Task Order_validation_covers_coverage_minimum_closed_and_invalid_options()
    {
        await using var h = await Harness.CreateAsync();
        var rid = await h.RestaurantIdAsync("Olive & Fire");
        var tiramisu = await h.ItemAsync("Tiramisu");
        var pizza = await h.ItemAsync("Margherita Pizza");
        await using var s = h.Scope();
        var svc = s.ServiceProvider.GetRequiredService<OrderService>();

        var outside = Food(rid, new[] { new OrderLineRequest(pizza.Id, 2) }) with { DeliveryPostalCode = "90210" };
        (await svc.QuoteAsync(outside, default)).Error!.Issues.Should().Contain(i => i.Code == "OUT_OF_COVERAGE");
        (await svc.QuoteAsync(Food(rid, new[] { new OrderLineRequest(tiramisu.Id, 1) }), default)).Error!.Issues.Should().Contain(i => i.Code == "MIN_ORDER");
        (await svc.QuoteAsync(Food(rid, new[] { new OrderLineRequest(pizza.Id, 2) }, scheduled: "2030-01-15T03:00"), default)).Error!.Issues.Should().Contain(i => i.Code == "CLOSED");
        (await svc.QuoteAsync(Food(rid, new[] { new OrderLineRequest(pizza.Id, 2, new[] { Guid.NewGuid() }) }), default)).Error!.Issues.Should().Contain(i => i.Code == "INVALID_OPTION");
        (await svc.QuoteAsync(Food(rid, new[] { new OrderLineRequest(pizza.Id, 0) }), default)).Error!.Issues.Should().Contain(i => i.Code == "INVALID_QUANTITY");
    }

    [Fact]
    public async Task Cannot_mix_items_from_other_restaurants()
    {
        await using var h = await Harness.CreateAsync();
        var rid = await h.RestaurantIdAsync("Olive & Fire");
        var sushi = await h.ItemAsync("Dragon Roll");
        await using var s = h.Scope();
        var r = await s.ServiceProvider.GetRequiredService<OrderService>().QuoteAsync(Food(rid, new[] { new OrderLineRequest(sushi.Id, 2) }), default);
        r.Error!.Issues.Should().Contain(i => i.Code == "MIXED_ORDER");
    }

    private static OrderRequest Product(Guid item, int qty, PaymentMethod pay = PaymentMethod.CardOnFile) =>
        new(CatalogItemKind.Product, null, new[] { new OrderLineRequest(item, qty) }, FulfillmentType.Delivery, "200 Park Ave", "10001", null, pay, null);

    [Fact]
    public async Task Out_of_stock_product_is_refused_with_clear_message()
    {
        await using var h = await Harness.CreateAsync();
        var mug = await h.ItemAsync("Limited Edition Mug");
        await using var s = h.Scope();
        var r = await s.ServiceProvider.GetRequiredService<OrderService>().QuoteAsync(Product(mug.Id, 1), default);
        r.Error!.Issues.Should().Contain(i => i.Code == "OUT_OF_STOCK" && i.Message.Contains("out of stock"));
        var headphones = await h.ItemAsync("Noise Cancelling Headphones");
        (await s.ServiceProvider.GetRequiredService<OrderService>().QuoteAsync(Product(headphones.Id, 9), default)).Error!.Issues
            .Should().Contain(i => i.Code == "OUT_OF_STOCK" || i.Code == "MAX_QUANTITY");
    }

    [Fact]
    public async Task Placing_then_cancelling_order_updates_stock_and_refunds()
    {
        await using var h = await Harness.CreateAsync();
        var mouse = await h.ItemAsync("Wireless Mouse");
        await using var s = h.Scope();
        var svc = s.ServiceProvider.GetRequiredService<OrderService>();
        var placed = await svc.PlaceAsync(h.Alice, Product(mouse.Id, 3), "ord-key", default);
        placed.IsSuccess.Should().BeTrue(placed.Error?.Message);
        placed.Value!.Reference.Should().StartWith("ORD-");
        placed.Value.PaymentStatus.Should().Be("AUTHORIZED");
        (await h.ItemAsync("Wireless Mouse")).StockQuantity.Should().Be(37);

        (await svc.CancelAsync(h.Bob, placed.Value.Id, default)).Error!.Code.Should().Be(ErrorCodes.NotFound);
        var cancelled = await svc.CancelAsync(h.Alice, placed.Value.Id, default);
        cancelled.Value!.Status.Should().Be("CANCELLED");
        cancelled.Value.PaymentStatus.Should().Be("REFUNDED");
        (await h.ItemAsync("Wireless Mouse")).StockQuantity.Should().Be(40);
        h.Payments.Refunds.Should().HaveCount(1);
        (await svc.CancelAsync(h.Alice, placed.Value.Id, default)).IsSuccess.Should().BeTrue(); // idempotent
        (await h.ItemAsync("Wireless Mouse")).StockQuantity.Should().Be(40);
    }

    [Fact]
    public async Task Payment_failure_creates_no_order_and_leaves_stock_untouched()
    {
        await using var h = await Harness.CreateAsync();
        h.Payments.Fail = true;
        var mouse = await h.ItemAsync("Wireless Mouse");
        await using var s = h.Scope();
        var r = await s.ServiceProvider.GetRequiredService<OrderService>().PlaceAsync(h.Alice, Product(mouse.Id, 2), "k", default);
        r.Error!.Code.Should().Be(ErrorCodes.PaymentFailed);
        (await h.WithDb(db => db.Orders.CountAsync())).Should().Be(0);
        (await h.ItemAsync("Wireless Mouse")).StockQuantity.Should().Be(40);
    }

    [Fact]
    public async Task Concurrent_orders_never_oversell_last_units()
    {
        await using var h = await Harness.CreateAsync();
        var hp = await h.ItemAsync("Noise Cancelling Headphones"); // stock 5
        var users = new[] { h.Alice, h.Bob, h.Staff };
        var results = await Task.WhenAll(Enumerable.Range(0, 6).Select(i => Task.Run(async () =>
        {
            try
            {
                await using var s = h.Scope();
                var r = await s.ServiceProvider.GetRequiredService<OrderService>().PlaceAsync(users[i % 3], Product(hp.Id, 2, PaymentMethod.CashOnDelivery), $"k{i}", default);
                return r.IsSuccess ? 2 : 0;
            }
            catch { return 0; }
        })));
        var sold = results.Sum();
        sold.Should().BeLessThanOrEqualTo(4); // 5 units: at most two orders of 2
        var stock = (await h.ItemAsync("Noise Cancelling Headphones")).StockQuantity;
        stock.Should().Be(5 - sold);
        stock.Should().BeGreaterThanOrEqualTo(0);
    }

    [Fact]
    public async Task Order_idempotency_key_prevents_duplicate_orders()
    {
        await using var h = await Harness.CreateAsync();
        var mouse = await h.ItemAsync("Wireless Mouse");
        await using var s = h.Scope();
        var svc = s.ServiceProvider.GetRequiredService<OrderService>();
        var a = await svc.PlaceAsync(h.Alice, Product(mouse.Id, 1), "same", default);
        var b = await svc.PlaceAsync(h.Alice, Product(mouse.Id, 1), "same", default);
        b.Value!.Id.Should().Be(a.Value!.Id);
        (await h.WithDb(db => db.Orders.CountAsync())).Should().Be(1);
        (await h.ItemAsync("Wireless Mouse")).StockQuantity.Should().Be(39);
    }

    [Fact]
    public async Task Tracking_is_limited_to_owner_but_staff_can_update_status()
    {
        await using var h = await Harness.CreateAsync();
        var mouse = await h.ItemAsync("Wireless Mouse");
        await using var s = h.Scope();
        var svc = s.ServiceProvider.GetRequiredService<OrderService>();
        var o = (await svc.PlaceAsync(h.Alice, Product(mouse.Id, 1), null, default)).Value!;
        (await svc.GetByReferenceAsync(h.Alice, o.Reference, default)).IsSuccess.Should().BeTrue();
        (await svc.GetByReferenceAsync(h.Bob, o.Reference, default)).Error!.Code.Should().Be(ErrorCodes.NotFound);
        (await svc.UpdateStatusAsync(h.Alice, o.Id, OrderStatus.Preparing, default)).Error!.Code.Should().Be(ErrorCodes.Forbidden);
        (await svc.UpdateStatusAsync(h.Staff, o.Id, OrderStatus.Preparing, default)).Value!.Status.Should().Be("PREPARING");
        (await svc.CancelAsync(h.Alice, o.Id, default)).Error!.Code.Should().Be(ErrorCodes.Conflict); // already preparing
    }
}
