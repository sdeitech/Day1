using Microsoft.Extensions.DependencyInjection;
using OrderBookingAgent.Application.Common;
using OrderBookingAgent.Application.DTOs;
using OrderBookingAgent.Application.Services;
using OrderBookingAgent.Application.Sessions;
using OrderBookingAgent.Tests.TestInfrastructure;

namespace OrderBookingAgent.Tests.Services;

public class CatalogAndDraftTests
{
    [Theory]
    [InlineData("dell laptop", 1)]
    [InlineData("wireless mouse", 8)]
    [InlineData("sony headphones", 12)]
    [InlineData("MON-LG-002", 10)]
    public async Task Product_search_finds_the_expected_product(string query, int expectedFirstId)
    {
        await using var host = await TestHost.CreateAsync();
        var result = await host.RunAsync(sp => sp.GetRequiredService<ProductCatalogService>().SearchAsync(query, null, 5));

        Assert.True(result.Succeeded);
        Assert.Equal(expectedFirstId, result.Data![0].ProductId);
    }

    [Fact]
    public async Task Plural_search_matches_singular_names()
    {
        await using var host = await TestHost.CreateAsync();
        var result = await host.RunAsync(sp => sp.GetRequiredService<ProductCatalogService>().SearchAsync("laptops", null, 5));

        Assert.Equal(5, result.Data!.Count);
        Assert.All(result.Data!, p => Assert.Equal("Laptops", p.Category));
        Assert.True(result.Data![0].IsOrderable);
    }

    [Fact]
    public async Task Product_search_returns_nothing_for_unknown_products_and_filters_by_category()
    {
        await using var host = await TestHost.CreateAsync();
        var none = await host.RunAsync(sp => sp.GetRequiredService<ProductCatalogService>().SearchAsync("submarine", null, 5));
        var monitors = await host.RunAsync(sp => sp.GetRequiredService<ProductCatalogService>().SearchAsync(null, "Monitors", 20));

        Assert.Empty(none.Data!);
        Assert.All(monitors.Data!, p => Assert.Equal("Monitors", p.Category));
        Assert.Equal(3, monitors.Data!.Count);
    }

    [Fact]
    public async Task Seed_catalog_has_at_least_15_products_in_inr()
    {
        await using var host = await TestHost.CreateAsync();
        var all = await host.RunAsync(sp => sp.GetRequiredService<ProductCatalogService>().SearchAsync("", null, 20));
        Assert.True(all.Data!.Count >= 15);
        Assert.All(all.Data!, p => Assert.Equal("INR", p.Currency));
    }

    [Theory]
    [InlineData(4, 3, true, null)]                              // exactly the stock
    [InlineData(4, 4, false, null)]                             // insufficient
    [InlineData(11, 1, false, null)]                            // out of stock
    [InlineData(5, 1, false, null)]                             // discontinued
    [InlineData(1, 0, false, ErrorCodes.InvalidQuantity)]
    [InlineData(1, 51, false, ErrorCodes.InvalidQuantity)]
    [InlineData(999, 1, false, ErrorCodes.ProductNotFound)]
    public async Task Inventory_validation(int productId, int qty, bool available, string? errorCode)
    {
        await using var host = await TestHost.CreateAsync();
        var result = await host.RunAsync(sp => sp.GetRequiredService<ProductCatalogService>().CheckInventoryAsync(productId, qty));

        if (errorCode is not null)
        {
            Assert.False(result.Succeeded);
            Assert.Equal(errorCode, result.Error!.Code);
        }
        else
        {
            Assert.Equal(available, result.Data!.IsAvailable);
        }
    }

    [Fact]
    public async Task Draft_creation_prices_items_and_reports_missing_customer_information()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();

        var result = await host.RunAsync(sp => sp.GetRequiredService<DraftOrderService>()
            .CreateDraftAsync(session, new CreateDraftRequest([new(1, 2), new(8, 1)])));

        Assert.True(result.Succeeded);
        Assert.Equal(136526.74m, result.Data!.Summary.GrandTotal);
        Assert.Equal(["customerName", "email", "phone", "deliveryAddress"], result.Data.MissingFields);
        Assert.False(result.Data.IsComplete);

        var state = await host.GetSessionAsync(session);
        Assert.Equal(WorkflowState.CollectingDetails, state!.WorkflowState);
        Assert.Equal(2, state.SelectedItems.Count);
        Assert.Equal(result.Data.Summary.OrderId, state.DraftOrderId);
    }

    [Theory]
    [InlineData(1, 0, ErrorCodes.InvalidQuantity)]
    [InlineData(1, 100, ErrorCodes.InvalidQuantity)]
    [InlineData(4, 10, ErrorCodes.InsufficientStock)]
    [InlineData(11, 1, ErrorCodes.InsufficientStock)]
    [InlineData(5, 1, ErrorCodes.ProductNotAvailable)]
    [InlineData(404, 1, ErrorCodes.ProductNotFound)]
    public async Task Draft_creation_rejects_invalid_items(int productId, int qty, string expectedCode)
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();

        var result = await host.RunAsync(sp => sp.GetRequiredService<DraftOrderService>()
            .CreateDraftAsync(session, new CreateDraftRequest([new(productId, qty)])));

        Assert.False(result.Succeeded);
        Assert.Equal(expectedCode, result.Error!.Code);
    }

    [Fact]
    public async Task Draft_creation_rejects_invalid_customer_details()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();

        var result = await host.RunAsync(sp => sp.GetRequiredService<DraftOrderService>().CreateDraftAsync(session,
            new CreateDraftRequest([new(1, 1)], new CustomerInfoInput("A", "not-an-email", "123"), new AddressDto("x", null, "", "", "1"))));

        Assert.False(result.Succeeded);
        Assert.Equal(ErrorCodes.ValidationFailed, result.Error!.Code);
        Assert.True(result.Error.Details!.Count >= 4);
    }

    [Fact]
    public async Task Missing_customer_information_prevents_presenting_for_confirmation()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();
        await host.RunAsync(sp => sp.GetRequiredService<DraftOrderService>().CreateDraftAsync(session,
            new CreateDraftRequest([new(1, 1)], new CustomerInfoInput("Asha Rao", null, null))));

        var summary = await host.RunAsync(sp => sp.GetRequiredService<DraftOrderService>().GetSummaryAsync(session, requestConfirmation: true));

        Assert.True(summary.Succeeded);
        Assert.False(summary.Data!.AwaitingConfirmation);
        Assert.Equal(["email", "phone", "deliveryAddress"], summary.Data.MissingFields);
        Assert.Null((await host.GetSessionAsync(session))!.PendingConfirmation);
    }

    [Fact]
    public async Task Updating_a_draft_bumps_version_and_invalidates_pending_confirmation()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();
        var draft = await host.CreateDraftAwaitingConfirmationAsync(session, "upd@example.com", new OrderItemRequest(1, 1), new OrderItemRequest(8, 1));
        Assert.Equal(WorkflowState.AwaitingConfirmation, (await host.GetSessionAsync(session))!.WorkflowState);

        var updated = await host.RunAsync(sp => sp.GetRequiredService<DraftOrderService>().UpdateDraftAsync(session,
            new UpdateDraftRequest(SetItems: [new(1, 3)], RemoveProductIds: [8])));

        Assert.True(updated.Succeeded);
        Assert.True(updated.Data!.Summary.Version > draft.Version);
        Assert.Single(updated.Data.Summary.Lines);
        Assert.Equal(3, updated.Data.Summary.Lines[0].Quantity);
        Assert.Equal("Draft", updated.Data.Summary.Status);
        var state = await host.GetSessionAsync(session);
        Assert.Null(state!.PendingConfirmation);
        Assert.Equal(WorkflowState.ReadyForReview, state.WorkflowState);
    }

    [Fact]
    public async Task Only_one_active_draft_per_session()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();
        await host.RunAsync(sp => sp.GetRequiredService<DraftOrderService>().CreateDraftAsync(session, new CreateDraftRequest([new(1, 1)])));
        var second = await host.RunAsync(sp => sp.GetRequiredService<DraftOrderService>().CreateDraftAsync(session, new CreateDraftRequest([new(2, 1)])));

        Assert.Equal(ErrorCodes.DraftAlreadyExists, second.Error!.Code);
    }

    [Fact]
    public async Task Removing_every_item_is_rejected()
    {
        await using var host = await TestHost.CreateAsync();
        var session = await host.NewSessionAsync();
        await host.RunAsync(sp => sp.GetRequiredService<DraftOrderService>().CreateDraftAsync(session, new CreateDraftRequest([new(1, 1)])));
        var result = await host.RunAsync(sp => sp.GetRequiredService<DraftOrderService>().UpdateDraftAsync(session, new UpdateDraftRequest(RemoveProductIds: [1])));
        Assert.Equal(ErrorCodes.EmptyOrder, result.Error!.Code);
    }
}
