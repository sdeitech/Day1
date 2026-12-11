using Microsoft.Extensions.DependencyInjection;
using OrderBookingAgent.Application.Common;
using OrderBookingAgent.Application.DTOs;
using OrderBookingAgent.Application.Services;
using OrderBookingAgent.Application.Sessions;
using OrderBookingAgent.Infrastructure.Persistence;
using OrderBookingAgent.Tests.TestInfrastructure;

namespace OrderBookingAgent.Tests.Services;

public class OrderBookingTests
{
    [Fact]
    public async Task Customer_confirmation_books_order_and_decrements_inventory_atomically()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();
        var draft = await host.CreateDraftAwaitingConfirmationAsync(session, "book@example.com", new OrderItemRequest(1, 2), new OrderItemRequest(8, 1));

        var result = await host.ConfirmByCustomerAsync(session, draft);

        Assert.True(result.Succeeded, result.Error?.Message);
        Assert.Matches(@"^ORD-\d{8}-[A-Z0-9]{6}$", result.Data!.OrderNumber);
        Assert.Equal("Confirmed", result.Data.Status);
        Assert.False(result.Data.WasAlreadyConfirmed);
        Assert.Equal(23, await host.StockAsync(1));
        Assert.Equal(199, await host.StockAsync(8));

        var stored = await host.RunAsync(sp => sp.GetRequiredService<OrderQueryService>().GetAsync(result.Data.OrderNumber));
        Assert.NotNull(stored);
        Assert.Equal(draft.GrandTotal, stored!.GrandTotal);

        var state = await host.GetSessionAsync(session);
        Assert.Equal(WorkflowState.Confirmed, state!.WorkflowState);
        Assert.Contains(result.Data.OrderNumber, state.ConfirmedOrderNumbers);
        Assert.Null(state.DraftOrderId);

        // A new customer record was created on booking.
        var customer = await host.RunAsync(sp => sp.GetRequiredService<Application.Abstractions.ICustomerRepository>().GetByEmailAsync("book@example.com"));
        Assert.NotNull(customer);
    }

    [Fact]
    public async Task Agent_tool_cannot_book_without_recorded_customer_confirmation()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();
        await host.CreateDraftAwaitingConfirmationAsync(session, "noconsent@example.com", new OrderItemRequest(1, 1));

        var result = await host.RunAsync(sp => sp.GetRequiredService<OrderBookingService>()
            .ConfirmAsync(new ConfirmOrderCommand(session, ConfirmationChannel.AgentTool)));

        Assert.False(result.Succeeded);
        Assert.Equal(ErrorCodes.ConfirmationRequired, result.Error!.Code);
        Assert.Equal(25, await host.StockAsync(1));
        Assert.Empty(await host.RunAsync(sp => sp.GetRequiredService<OrderQueryService>().ListAsync(null, null, false)));
    }

    [Fact]
    public async Task Confirmation_is_bound_to_the_exact_draft_version()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();
        var draft = await host.CreateDraftAwaitingConfirmationAsync(session, "ver@example.com", new OrderItemRequest(1, 1));

        var stale = await host.RunAsync(sp => sp.GetRequiredService<OrderBookingService>().ConfirmAsync(
            new ConfirmOrderCommand(session, ConfirmationChannel.CustomerAction, draft.OrderId, draft.Version - 1)));

        Assert.Equal(ErrorCodes.VersionMismatch, stale.Error!.Code);
    }

    [Fact]
    public async Task Booking_requires_the_summary_to_have_been_presented()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();
        var created = await host.RunAsync(sp => sp.GetRequiredService<DraftOrderService>().CreateDraftAsync(session,
            new CreateDraftRequest([new(1, 1)], new CustomerInfoInput("Test Customer", "nosum@example.com", "9876501234"), TestHost.ValidAddress)));

        var result = await host.ConfirmByCustomerAsync(session, created.Data!.Summary);

        Assert.Equal(ErrorCodes.SummaryNotPresented, result.Error!.Code);
    }

    [Fact]
    public async Task Repeated_confirmation_is_idempotent_and_never_creates_a_second_order()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();
        var draft = await host.CreateDraftAwaitingConfirmationAsync(session, "idem@example.com", new OrderItemRequest(2, 1));

        var first = await host.ConfirmByCustomerAsync(session, draft, "key-123");
        var second = await host.ConfirmByCustomerAsync(session, draft, "key-123");

        Assert.True(first.Succeeded);
        Assert.True(second.Succeeded);
        Assert.True(second.Data!.WasAlreadyConfirmed);
        Assert.Equal(first.Data!.OrderNumber, second.Data.OrderNumber);
        Assert.Single(await host.RunAsync(sp => sp.GetRequiredService<OrderQueryService>().ListAsync(null, null, false)));
        Assert.Equal(14, await host.StockAsync(2));
    }

    [Fact]
    public async Task Identical_order_by_same_customer_within_window_is_rejected_as_duplicate()
    {
        await using var host = await TestHost.CreateAsync();
        var s1 = await host.NewSessionAsync();
        var d1 = await host.CreateDraftAwaitingConfirmationAsync(s1, "dup@example.com", new OrderItemRequest(9, 1));
        Assert.True((await host.ConfirmByCustomerAsync(s1, d1)).Succeeded);

        var s2 = await host.NewSessionAsync();
        var d2 = await host.CreateDraftAwaitingConfirmationAsync(s2, "dup@example.com", new OrderItemRequest(9, 1));
        var duplicate = await host.ConfirmByCustomerAsync(s2, d2);

        Assert.Equal(ErrorCodes.DuplicateOrder, duplicate.Error!.Code);
        Assert.Equal(29, await host.StockAsync(9));
    }

    [Fact]
    public async Task Insufficient_inventory_at_booking_time_is_rejected()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();
        var draft = await host.CreateDraftAwaitingConfirmationAsync(session, "stock@example.com", new OrderItemRequest(4, 3));

        // Someone else buys the stock after the summary was shown.
        await host.RunAsync(async sp =>
        {
            var db = sp.GetRequiredService<OrderBookingDbContext>();
            (await db.Products.FindAsync(4))!.ReserveStock(2);
            await db.SaveChangesAsync();
        });

        var result = await host.ConfirmByCustomerAsync(session, draft);

        Assert.Equal(ErrorCodes.InsufficientStock, result.Error!.Code);
        Assert.Equal(1, await host.StockAsync(4));
    }

    [Fact]
    public async Task Price_change_after_summary_forces_reconfirmation()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();
        var draft = await host.CreateDraftAwaitingConfirmationAsync(session, "price@example.com", new OrderItemRequest(12, 1));

        await host.RunAsync(async sp =>
        {
            var db = sp.GetRequiredService<OrderBookingDbContext>();
            (await db.Products.FindAsync(12))!.ChangePrice(27990m);
            await db.SaveChangesAsync();
        });

        var result = await host.ConfirmByCustomerAsync(session, draft);

        Assert.Equal(ErrorCodes.PriceChanged, result.Error!.Code);
        Assert.Equal(27990m, result.Data!.Summary.Lines[0].UnitPrice);
        Assert.Equal(18, await host.StockAsync(12));
        Assert.Null((await host.GetSessionAsync(session))!.PendingConfirmation);
    }

    [Fact]
    public async Task Cancelling_a_booked_order_restores_inventory()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();
        var draft = await host.CreateDraftAwaitingConfirmationAsync(session, "cancel@example.com", new OrderItemRequest(13, 4));
        var booked = await host.ConfirmByCustomerAsync(session, draft);
        Assert.Equal(146, await host.StockAsync(13));

        var cancelled = await host.RunAsync(sp => sp.GetRequiredService<OrderBookingService>().CancelAsync(session, booked.Data!.OrderNumber, "Changed my mind"));

        Assert.True(cancelled.Succeeded);
        Assert.Equal("Cancelled", cancelled.Data!.Status);
        Assert.Equal(150, await host.StockAsync(13));

        var again = await host.RunAsync(sp => sp.GetRequiredService<OrderBookingService>().CancelAsync(session, booked.Data!.OrderNumber, null));
        Assert.Equal(ErrorCodes.InvalidStatusTransition, again.Error!.Code);
    }

    [Fact]
    public async Task Cancelling_the_draft_discards_it_and_cancelled_drafts_cannot_be_confirmed()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();
        var draft = await host.CreateDraftAwaitingConfirmationAsync(session, "draftcancel@example.com", new OrderItemRequest(1, 1));

        var cancelled = await host.RunAsync(sp => sp.GetRequiredService<OrderBookingService>().CancelAsync(session, null, null));
        var confirm = await host.ConfirmByCustomerAsync(session, draft);

        Assert.True(cancelled.Succeeded);
        Assert.Equal(WorkflowState.Cancelled, (await host.GetSessionAsync(session))!.WorkflowState);
        Assert.Equal(ErrorCodes.OrderCancelled, confirm.Error!.Code);
    }

    [Fact]
    public async Task Concurrent_confirmations_for_the_last_units_book_exactly_one_order()
    {
        await using var host = await TestHost.CreateAsync();
        // Product 4 (MacBook Air) has 3 units; two customers each want all 3.
        var s1 = await host.NewSessionAsync();
        var s2 = await host.NewSessionAsync();
        var d1 = await host.CreateDraftAwaitingConfirmationAsync(s1, "race1@example.com", new OrderItemRequest(4, 3));
        var d2 = await host.CreateDraftAwaitingConfirmationAsync(s2, "race2@example.com", new OrderItemRequest(4, 3));

        var results = await Task.WhenAll(
            Task.Run(() => host.ConfirmByCustomerAsync(s1, d1)),
            Task.Run(() => host.ConfirmByCustomerAsync(s2, d2)));

        Assert.Single(results, r => r.Succeeded);
        Assert.Single(results, r => !r.Succeeded && r.Error!.Code == ErrorCodes.InsufficientStock);
        Assert.Equal(0, await host.StockAsync(4));
    }

    [Fact]
    public async Task Concurrent_duplicate_clicks_produce_a_single_order()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();
        var draft = await host.CreateDraftAwaitingConfirmationAsync(session, "clicks@example.com", new OrderItemRequest(7, 2));

        var results = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => Task.Run(() => host.ConfirmByCustomerAsync(session, draft))));

        Assert.All(results, r => Assert.True(r.Succeeded));
        Assert.Single(results.Select(r => r.Data!.OrderNumber).Distinct());
        Assert.Equal(38, await host.StockAsync(7));
    }

    [Fact]
    public async Task Sessions_are_isolated_from_each_others_orders()
    {
        await using var host = await TestHost.CreateAsync();
        var owner = await host.NewSessionAsync();
        var other = await host.NewSessionAsync();
        var draft = await host.CreateDraftAwaitingConfirmationAsync(owner, "owner@example.com", new OrderItemRequest(15, 2));
        var booked = await host.ConfirmByCustomerAsync(owner, draft);

        var status = await host.RunAsync(sp => sp.GetRequiredService<OrderBookingService>().GetStatusAsync(other, booked.Data!.OrderNumber));
        var cancel = await host.RunAsync(sp => sp.GetRequiredService<OrderBookingService>().CancelAsync(other, booked.Data!.OrderNumber, null));
        var confirmOthers = await host.RunAsync(sp => sp.GetRequiredService<OrderBookingService>().ConfirmAsync(
            new ConfirmOrderCommand(other, ConfirmationChannel.CustomerAction, draft.OrderId, draft.Version)));
        var ownStatus = await host.RunAsync(sp => sp.GetRequiredService<OrderBookingService>().GetStatusAsync(owner, booked.Data!.OrderNumber));

        Assert.Equal(ErrorCodes.OrderNotFound, status.Error!.Code);
        Assert.Equal(ErrorCodes.OrderNotFound, cancel.Error!.Code);
        Assert.Equal(ErrorCodes.OrderNotFound, confirmOthers.Error!.Code);
        Assert.True(ownStatus.Succeeded);
        Assert.Null((await host.GetSessionAsync(other))!.DraftOrderId);
    }

    [Fact]
    public async Task Returning_customer_lookup_requires_matching_email_and_phone()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();

        var wrongPhone = await host.RunAsync(sp => sp.GetRequiredService<CustomerService>().GetVerifiedCustomerAsync(session, "priya.sharma@example.com", "9000000000"));
        var ok = await host.RunAsync(sp => sp.GetRequiredService<CustomerService>().GetVerifiedCustomerAsync(session, "Priya.Sharma@example.com", "+91 98765 43210"));

        Assert.Equal(ErrorCodes.CustomerNotFound, wrongPhone.Error!.Code);
        Assert.True(ok.Succeeded);
        Assert.Equal("CUST-1001", ok.Data!.CustomerCode);
        var state = await host.GetSessionAsync(session);
        Assert.Equal(ok.Data.CustomerId, state!.VerifiedCustomerId);
        Assert.Equal("Bengaluru", state.DeliveryAddress!.City);
    }
}
