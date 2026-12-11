using OrderAgent.Web.Agent;
using OrderAgent.Web.Data;
using OrderAgent.Web.Models;

namespace OrderAgent.Tests;

/// <summary>The built-in agent: no API key, no network.</summary>
public class LocalAgentTests
{
    private readonly InMemoryOrderStore _store = new();
    private readonly LocalOrderAgentService _agent;

    public LocalAgentTests() =>
        _agent = new LocalOrderAgentService(new OrderTools(_store), _store, TimeProvider.System);

    private Task<AgentResponse> Say(string text, string? conv = null) => _agent.ChatAsync(conv, text, default);

    [Fact]
    public async Task OneMessageOrder_AsksApproval_ThenPlaces()
    {
        var res = await Say("CUST-1 ke liye 2 Mechanical Keyboard order karo, address 12 MG Road, Indore");

        Assert.Equal(AgentStatus.AwaitingApproval, res.Status);
        var action = Assert.Single(res.PendingActions);
        Assert.Equal("create_order", action.Tool);
        Assert.Contains("2 x Mechanical Keyboard", action.Summary);
        Assert.Contains("12 MG Road, Indore", action.Summary);
        Assert.Contains("Total Rs.6998", action.Summary);
        Assert.Null(_store.GetOrder("ORD-1002"));

        var done = await _agent.ResolveApprovalsAsync(res.ConversationId, [new(action.ActionId, true)], default);

        Assert.Equal(AgentStatus.Completed, done.Status);
        Assert.Contains("ORD-1002", done.Reply);
        Assert.Equal(6, _store.SearchProducts("SKU-200").Single().Stock);
    }

    [Fact]
    public async Task MissingDetails_AreAskedOneByOne()
    {
        var r1 = await Say("mujhe do keyboard chahiye");
        Assert.Contains("CUST-1", r1.Reply);                 // asks for customer

        var r2 = await Say("CUST-5", r1.ConversationId);
        Assert.Contains("address", r2.Reply, StringComparison.OrdinalIgnoreCase);

        var r3 = await Say("45 Park Street, Bhopal", r1.ConversationId);
        var action = Assert.Single(r3.PendingActions);
        Assert.Contains("CUST-5", action.Summary);
        Assert.Contains("2 x Mechanical Keyboard", action.Summary);
        Assert.Contains("45 Park Street, Bhopal", action.Summary);
    }

    [Fact]
    public async Task OutOfStock_SuggestsAlternatives_WithoutApproval()
    {
        var res = await Say("CUST-3 ko ek USB-C hub chahiye, address Sector 5, Noida");

        Assert.Equal(AgentStatus.Completed, res.Status);
        Assert.Empty(res.PendingActions);
        Assert.Contains("Only 0", res.Reply);
        Assert.Contains("in stock", res.Reply);
    }

    [Fact]
    public async Task Reject_DoesNotPlaceOrder()
    {
        var res = await Say("CUST-1 ke liye 1 monitor order karo address Indore");
        var done = await _agent.ResolveApprovalsAsync(res.ConversationId, [new(res.PendingActions[0].ActionId, false)], default);

        Assert.Contains("place nahi", done.Reply);
        Assert.Equal(3, _store.SearchProducts("SKU-300").Single().Stock);
    }

    [Fact]
    public async Task TrackOrder()
    {
        var res = await Say("ORD-1000 kahan hai?");
        Assert.Contains("ship ho chuka", res.Reply);
        Assert.Equal("get_order", Assert.Single(res.ToolCalls).Tool);
    }

    [Fact]
    public async Task CancelOrder_NeedsApproval()
    {
        var res = await Say("ORD-1001 cancel kar do");
        var action = Assert.Single(res.PendingActions);
        Assert.Equal("cancel_order", action.Tool);

        await _agent.ResolveApprovalsAsync(res.ConversationId, [new(action.ActionId, true)], default);
        Assert.Equal(OrderStatus.Cancelled, _store.GetOrder("ORD-1001")!.Status);
    }

    [Fact]
    public async Task CancelWithoutId_AsksForIt()
    {
        var r1 = await Say("ek order cancel karna hai");
        Assert.Contains("ORD-", r1.Reply);
        var r2 = await Say("ORD-1001", r1.ConversationId);
        Assert.Equal("cancel_order", Assert.Single(r2.PendingActions).Tool);
    }

    [Fact]
    public async Task ShippedOrder_CannotBeCancelled()
    {
        var res = await Say("ORD-1000 cancel karo");
        Assert.Empty(res.PendingActions);
        Assert.Contains("cannot be cancelled", res.Reply);
    }

    [Theory]
    [InlineData("Saare products aur unka stock dikhao", "27-inch Monitor")]
    [InlineData("keyboard ka stock kitna hai", "Mechanical Keyboard")]
    [InlineData("CUST-2 ke orders dikhao", "ORD-1001")]
    [InlineData("hello", "Main ye kar sakta hoon")]
    public async Task ReadOnlyQuestions(string text, string expected)
    {
        var res = await Say(text);
        Assert.Equal(AgentStatus.Completed, res.Status);
        Assert.Contains(expected, res.Reply);
    }

    [Fact]
    public async Task DeDo_IsNotReadAsQuantityTwo()
    {
        var res = await Say("CUST-1 ko ek keyboard de do aur monitor bhi, address Indore");
        var summary = Assert.Single(res.PendingActions).Summary;
        Assert.Contains("1 x Mechanical Keyboard", summary);
        Assert.Contains("1 x 27-inch Monitor", summary);
    }
}
