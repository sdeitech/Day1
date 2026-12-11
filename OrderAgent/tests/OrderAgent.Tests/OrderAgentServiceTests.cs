using Anthropic.Exceptions;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using OrderAgent.Web.Agent;
using OrderAgent.Web.Data;
using OrderAgent.Web.Models;

namespace OrderAgent.Tests;

public class OrderAgentServiceTests
{
    private readonly FakeClaude _claude = new();
    private readonly InMemoryOrderStore _store = new();
    private readonly OrderAgentService _agent;

    public OrderAgentServiceTests()
    {
        var options = Options.Create(new AgentOptions());
        _agent = new OrderAgentService(
            _claude.CreateClient(),
            new OrderTools(_store),
            new InMemoryConversationStore(options, TimeProvider.System),
            options,
            NullLogger<OrderAgentService>.Instance);
    }

    private static object KeyboardOrder => new
    {
        customer_id = "CUST-1",
        shipping_address = "12 MG Road, Indore",
        items = new[] { new { sku = "SKU-200", quantity = 2 } },
    };

    [Fact]
    public async Task ReadTools_RunWithoutApproval()
    {
        _claude.ToolUse("toolu_1", "get_order", new { order_id = "ORD-1000" })
               .Text("**ORD-1000** shipped ho chuka hai.");

        var res = await _agent.ChatAsync(null, "ORD-1000 kahan hai?", default);

        Assert.Equal(AgentStatus.Completed, res.Status);
        Assert.Equal("**ORD-1000** shipped ho chuka hai.", res.Reply);
        Assert.Empty(res.PendingActions);
        var call = Assert.Single(res.ToolCalls);
        Assert.Equal("get_order", call.Tool);
        var result = Assert.Single(_claude.ToolResultsInRequest(1));
        Assert.Equal("toolu_1", result["tool_use_id"]!.GetValue<string>());
        Assert.Contains("Shipped", result["content"]!.ToString());
    }

    [Fact]
    public async Task CreateOrder_PausesForApproval_ThenPlacesOrder()
    {
        _claude.ToolUse("toolu_1", "search_products", new { query = "keyboard" })
               .ToolUse("toolu_2", "create_order", KeyboardOrder)
               .Text("Order **ORD-1002** place ho gaya.");

        var paused = await _agent.ChatAsync(null, "CUST-1 ke liye 2 keyboard", default);

        Assert.Equal(AgentStatus.AwaitingApproval, paused.Status);
        var pending = Assert.Single(paused.PendingActions);
        Assert.Equal("toolu_2", pending.ActionId);
        Assert.Contains("Total Rs.6998", pending.Summary);
        Assert.Null(_store.GetOrder("ORD-1002"));                 // nothing written yet

        var done = await _agent.ResolveApprovalsAsync(paused.ConversationId, [new("toolu_2", true)], default);

        Assert.Equal(AgentStatus.Completed, done.Status);
        Assert.NotNull(_store.GetOrder("ORD-1002"));
        Assert.Equal(6, _store.SearchProducts("SKU-200").Single().Stock);

        var sent = Assert.Single(_claude.ToolResultsInRequest(2));
        Assert.Equal("toolu_2", sent["tool_use_id"]!.GetValue<string>());
        Assert.Contains("ORD-1002", sent["content"]!.ToString());
    }

    [Fact]
    public async Task DeclinedAction_IsNotExecuted_AndClaudeIsTold()
    {
        _claude.ToolUse("toolu_1", "create_order", KeyboardOrder)
               .Text("Theek hai, order place nahi kiya.");

        var paused = await _agent.ChatAsync(null, "order karo", default);
        await _agent.ResolveApprovalsAsync(paused.ConversationId, [new("toolu_1", false)], default);

        Assert.Null(_store.GetOrder("ORD-1002"));
        var sent = Assert.Single(_claude.ToolResultsInRequest(1));
        Assert.True(sent["is_error"]!.GetValue<bool>());
        Assert.Contains("declined", sent["content"]!.ToString());
    }

    [Fact]
    public async Task CancelOrder_GoesThroughApproval()
    {
        _claude.ToolUse("toolu_1", "cancel_order", new { order_id = "ORD-1001", reason = "customer request" })
               .Text("**ORD-1001** cancel ho gaya.");

        var paused = await _agent.ChatAsync(null, "ORD-1001 cancel karo", default);
        Assert.Equal(OrderStatus.Placed, _store.GetOrder("ORD-1001")!.Status);

        await _agent.ResolveApprovalsAsync(paused.ConversationId, [new("toolu_1", true)], default);
        Assert.Equal(OrderStatus.Cancelled, _store.GetOrder("ORD-1001")!.Status);
    }

    [Fact]
    public async Task InvalidWrite_SkipsApproval_AndReturnsErrorToClaude()
    {
        _claude.ToolUse("toolu_1", "create_order", new
               {
                   customer_id = "CUST-1",
                   shipping_address = "Indore",
                   items = new[] { new { sku = "SKU-400", quantity = 1 } },   // out of stock
               })
               .Text("USB-C Hub abhi stock me nahi hai.");

        var res = await _agent.ChatAsync(null, "USB hub chahiye", default);

        Assert.Equal(AgentStatus.Completed, res.Status);
        Assert.Empty(res.PendingActions);
        var sent = Assert.Single(_claude.ToolResultsInRequest(1));
        Assert.True(sent["is_error"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Chat_WhileApprovalPending_IsRejected()
    {
        _claude.ToolUse("toolu_1", "create_order", KeyboardOrder);
        var paused = await _agent.ChatAsync(null, "order karo", default);

        await Assert.ThrowsAsync<ConversationConflictException>(() =>
            _agent.ChatAsync(paused.ConversationId, "aur kuch?", default));
        await Assert.ThrowsAsync<ConversationConflictException>(() =>
            _agent.ResolveApprovalsAsync(paused.ConversationId, [new("wrong_id", true)], default));
    }

    [Fact]
    public async Task FailedClaudeCall_RollsBackTurn_SoRetryWorks()
    {
        _claude.Text("Hello!");
        var first = await _agent.ChatAsync(null, "hi", default);

        _claude.Fail();
        await Assert.ThrowsAnyAsync<AnthropicException>(() => _agent.ChatAsync(first.ConversationId, "fail please", default));

        _claude.Text("Retry worked.");
        var retry = await _agent.ChatAsync(first.ConversationId, "try again", default);

        Assert.Equal("Retry worked.", retry.Reply);
        // History sent on the retry: user, assistant, user - the failed turn is gone.
        var msgs = _claude.Requests[^1]["messages"]!.AsArray();
        Assert.Equal(3, msgs.Count);
        Assert.Equal("try again", msgs[2]!["content"]!.ToString());
    }

    [Fact]
    public async Task Request_UsesConfiguredModel_StrictTools_AndFallbacks()
    {
        _claude.Text("Namaste!");
        await _agent.ChatAsync(null, "hi", default);

        var req = _claude.Requests[0];
        Assert.Equal("claude-opus-5-5", req["model"]!.GetValue<string>());
        Assert.Equal("default", req["fallbacks"]!.GetValue<string>());
        Assert.Equal("medium", req["output_config"]!["effort"]!.GetValue<string>());
        Assert.All(req["tools"]!.AsArray(), t => Assert.True(t!["strict"]!.GetValue<bool>()));
    }
}
