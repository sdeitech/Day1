using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using OrderAgent.Web.Models;

namespace OrderAgent.Tests;

/// <summary>HTTP-level tests of the REST endpoints and the UI files (no Claude calls).</summary>
public class ApiTests(WebApplicationFactory<Program> factory) : IClassFixture<WebApplicationFactory<Program>>
{
    private readonly HttpClient _http = factory.CreateClient();

    [Fact]
    public async Task RootServesUi()
    {
        var html = await _http.GetStringAsync("/");
        Assert.Contains("Order Agent", html);
        Assert.Equal(HttpStatusCode.OK, (await _http.GetAsync("/js/app.js")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await _http.GetAsync("/css/app.css")).StatusCode);
    }

    [Fact]
    public async Task AgentInfo_DefaultsToBuiltInAgent()
    {
        var info = await _http.GetFromJsonAsync<AgentInfo>("/api/agent/info");
        Assert.Equal("local", info!.Mode);
    }

    [Fact]
    public async Task Chat_WorksWithoutApiKey()
    {
        var res = await _http.PostAsJsonAsync("/api/agent/chat", new ChatRequest("ORD-1000 ka status kya hai?"));
        res.EnsureSuccessStatusCode();
        var body = await res.Content.ReadFromJsonAsync<AgentResponse>();
        Assert.Contains("ORD-1000", body!.Reply);
    }

    [Fact]
    public async Task ListOrders_ReturnsSeededOrders()
    {
        var orders = await _http.GetFromJsonAsync<List<OrderDto>>("/api/orders");
        Assert.Contains(orders!, o => o.OrderId == "ORD-1000" && o.Status == "Shipped");
    }

    [Fact]
    public async Task UnknownOrder_Returns404()
    {
        var res = await _http.GetAsync("/api/orders/ORD-404");
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
    }

    [Fact]
    public async Task CreateOrder_OutOfStock_Returns422ProblemDetails()
    {
        var res = await _http.PostAsJsonAsync("/api/orders",
            new CreateOrderRequest("CUST-2", "Bhopal", [new("SKU-400", 1)]));

        Assert.Equal(HttpStatusCode.UnprocessableEntity, res.StatusCode);
        Assert.Contains("Only 0", await res.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task CreateOrder_InvalidBody_Returns400()
    {
        var res = await _http.PostAsJsonAsync("/api/orders", new { customerId = "C" });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
    }

    [Fact]
    public async Task Approvals_ForUnknownConversation_Return404()
    {
        var res = await _http.PostAsJsonAsync("/api/agent/conversations/conv_missing/approvals",
            new ApprovalRequest([new("toolu_x", true)]));
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
    }
}
