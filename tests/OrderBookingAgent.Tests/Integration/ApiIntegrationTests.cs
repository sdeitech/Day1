using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using OrderBookingAgent.API.Contracts;
using OrderBookingAgent.Application.DTOs;

namespace OrderBookingAgent.Tests.Integration;

public sealed class ApiFactory : WebApplicationFactory<Program>
{
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        builder.UseSetting("Database:InMemoryDatabaseName", $"api-tests-{Guid.NewGuid():N}");
        builder.UseSetting("AI:Provider", "Mock");
        builder.UseSetting("RateLimiting:ChatPermitsPerMinute", "1000");
        builder.UseSetting("Serilog:MinimumLevel:Default", "Warning");
    }
}

/// <summary>End-to-end HTTP tests through the real ASP.NET Core pipeline (controllers, validation, Swagger, health).</summary>
public class ApiIntegrationTests : IClassFixture<ApiFactory>
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new JsonStringEnumConverter() } };
    private readonly HttpClient _client;

    public ApiIntegrationTests(ApiFactory factory) => _client = factory.CreateClient();

    [Fact]
    public async Task Health_endpoint_reports_database_and_ai_provider()
    {
        var response = await _client.GetAsync("/health");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadAsStringAsync();
        Assert.Contains("\"database\"", body);
        Assert.Contains("\"isMock\": true", body);
    }

    [Fact]
    public async Task Swagger_document_and_ui_are_available()
    {
        var doc = await _client.GetStringAsync("/swagger/v1/swagger.json");
        Assert.Contains("/api/agent/chat", doc);
        Assert.Contains("/api/agent/session/{sessionId}/confirm", doc);
        Assert.Equal(HttpStatusCode.OK, (await _client.GetAsync("/swagger/index.html")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await _client.GetAsync("/")).StatusCode);
    }

    [Fact]
    public async Task Products_endpoints()
    {
        var all = await _client.GetFromJsonAsync<List<ProductDto>>("/api/products", Json);
        Assert.True(all!.Count >= 15);

        var search = await _client.GetFromJsonAsync<List<ProductDto>>("/api/products?search=monitor", Json);
        Assert.All(search!, p => Assert.Equal("Monitors", p.Category));

        var one = await _client.GetFromJsonAsync<ProductDto>("/api/products/1", Json);
        Assert.Equal("LAP-DEL-001", one!.Sku);

        Assert.Equal(HttpStatusCode.NotFound, (await _client.GetAsync("/api/products/9999")).StatusCode);
    }

    [Fact]
    public async Task Session_endpoints_and_validation()
    {
        var created = await _client.PostAsync("/api/agent/session", null);
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var session = await created.Content.ReadFromJsonAsync<CreateSessionResponse>(Json);
        Assert.True(session!.AiProvider.IsMock);

        Assert.Equal(HttpStatusCode.OK, (await _client.GetAsync($"/api/agent/session/{session.SessionId}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _client.GetAsync("/api/agent/session/sess_doesnotexist")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _client.GetAsync("/api/agent/session/../../etc")).StatusCode);

        var empty = await _client.PostAsJsonAsync("/api/agent/chat", new { sessionId = session.SessionId, message = "" });
        Assert.Equal(HttpStatusCode.BadRequest, empty.StatusCode);

        var unknown = await _client.PostAsJsonAsync("/api/agent/chat", new { sessionId = "sess_unknown123", message = "hi" });
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);

        var tooLong = await _client.PostAsJsonAsync("/api/agent/chat", new { sessionId = session.SessionId, message = new string('x', 2001) });
        Assert.Equal(HttpStatusCode.BadRequest, tooLong.StatusCode);
    }

    [Fact]
    public async Task Chat_without_session_id_creates_a_session()
    {
        var response = await _client.PostAsJsonAsync("/api/agent/chat", new { message = "show me headphones" });
        response.EnsureSuccessStatusCode();
        var chat = await response.Content.ReadFromJsonAsync<ChatResponse>(Json);
        Assert.StartsWith("sess_", chat!.SessionId);
        Assert.NotEmpty(chat.Products);
        Assert.True(chat.AiProvider.IsMock);
    }

    [Fact]
    public async Task Complete_booking_through_chat_and_confirm_button()
    {
        var chat1 = await Chat(null, "I want 1 LG 4K monitor and 2 polo t-shirts");
        var sessionId = chat1.SessionId;
        Assert.Equal(2, chat1.DraftOrder!.Lines.Count);

        var chat2 = await Chat(sessionId, "My name is Ananya Iyer, email ananya.api@example.com, phone 9988776655, address: 7 Besant Nagar, Chennai, Tamil Nadu 600090");
        Assert.True(chat2.AwaitingConfirmation);
        var draft = chat2.DraftOrder!;

        // Wrong version -> 409, nothing booked.
        var stale = await _client.PostAsJsonAsync($"/api/agent/session/{sessionId}/confirm", new { draftOrderId = draft.OrderId, draftVersion = draft.Version + 5 });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Contains("VERSION_MISMATCH", await stale.Content.ReadAsStringAsync());

        var stockBefore = (await _client.GetFromJsonAsync<ProductDto>("/api/products/10", Json))!.AvailableQuantity;
        var key = Guid.NewGuid().ToString();
        var confirm = await _client.PostAsJsonAsync($"/api/agent/session/{sessionId}/confirm", new { draftOrderId = draft.OrderId, draftVersion = draft.Version, idempotencyKey = key });
        Assert.Equal(HttpStatusCode.OK, confirm.StatusCode);
        var booked = (await confirm.Content.ReadFromJsonAsync<ConfirmOrderResponse>(Json))!.Order;
        Assert.Matches(@"^ORD-\d{8}-[A-Z0-9]{6}$", booked.OrderNumber);

        // Retry with the same key -> same order, no duplicate.
        var retry = await _client.PostAsJsonAsync($"/api/agent/session/{sessionId}/confirm", new { draftOrderId = draft.OrderId, draftVersion = draft.Version, idempotencyKey = key });
        var retried = (await retry.Content.ReadFromJsonAsync<ConfirmOrderResponse>(Json))!.Order;
        Assert.Equal(booked.OrderNumber, retried.OrderNumber);
        Assert.True(retried.WasAlreadyConfirmed);

        var stockAfter = (await _client.GetFromJsonAsync<ProductDto>("/api/products/10", Json))!.AvailableQuantity;
        Assert.Equal(stockBefore - 1, stockAfter);

        var order = await _client.GetFromJsonAsync<OrderSummaryDto>($"/api/orders/{booked.OrderNumber}", Json);
        Assert.Equal("Confirmed", order!.Status);
        var byId = await _client.GetFromJsonAsync<OrderSummaryDto>($"/api/orders/{booked.OrderId}", Json);
        Assert.Equal(booked.OrderNumber, byId!.OrderNumber);
        var list = await _client.GetFromJsonAsync<List<OrderSummaryDto>>($"/api/orders?sessionId={sessionId}", Json);
        Assert.Single(list!);

        var state = await _client.GetFromJsonAsync<SessionStateResponse>($"/api/agent/session/{sessionId}", Json);
        Assert.Equal("Confirmed", state!.WorkflowState);
        Assert.Contains(booked.OrderNumber, state.ConfirmedOrderNumbers);

        var status = await Chat(sessionId, $"what is the status of {booked.OrderNumber}");
        Assert.Contains("Confirmed", status.Reply);
    }

    [Fact]
    public async Task Confirm_without_presented_summary_is_rejected()
    {
        var chat = await Chat(null, "I want 1 stapler");
        var response = await _client.PostAsJsonAsync($"/api/agent/session/{chat.SessionId}/confirm",
            new { draftOrderId = chat.DraftOrder!.OrderId, draftVersion = chat.DraftOrder.Version });
        Assert.Equal(HttpStatusCode.UnprocessableEntity, response.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _client.GetAsync("/api/orders/ORD-20990101-NOPE00")).StatusCode);
    }

    private async Task<ChatResponse> Chat(string? sessionId, string message)
    {
        var response = await _client.PostAsJsonAsync("/api/agent/chat", new { sessionId, message });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<ChatResponse>(Json))!;
    }
}
