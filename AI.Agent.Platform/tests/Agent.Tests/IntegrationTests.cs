using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Agent.Application.Abstractions;
using Agent.Domain.Enums;
using Agent.Flourish;
using Agent.Flourish.Integration;
using Agent.Infrastructure.Persistence;
using Agent.Shared.Common;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;

namespace Agent.Tests;

/// <summary>
/// Deterministic stand-in for an LLM: each step inspects the conversation and returns either tool calls or text.
/// Lets the full pipeline (auth → orchestrator → policies → tools → persistence) run without any API key.
/// </summary>
public sealed class ScriptedLlm : ILLMProvider, ILLMProviderFactory
{
    public ConcurrentQueue<Func<LlmRequest, LlmResponse>> Steps { get; } = new();
    public List<LlmRequest> Requests { get; } = [];

    public string Name => "Scripted";
    public string DefaultModel => "scripted";
    public bool IsConfigured => true;
    public bool SupportsEmbeddings => false;

    public Task<LlmResponse> CompleteAsync(LlmRequest request, CancellationToken ct)
    {
        lock (Requests) Requests.Add(request);
        return Task.FromResult(Steps.TryDequeue(out var step) ? step(request) : Text("OK."));
    }

    public async Task<LlmResponse> StreamAsync(LlmRequest request, Func<string, Task> onTextDelta, CancellationToken ct)
    {
        var response = await CompleteAsync(request, ct);
        if (response.Content is not null) await onTextDelta(response.Content);
        return response;
    }

    public Task<IReadOnlyList<float[]>> EmbedAsync(IReadOnlyList<string> inputs, CancellationToken ct) => throw new NotSupportedException();
    public decimal EstimateCost(LlmUsage usage) => 0;
    public ILLMProvider Get(string? name) => this;
    public IReadOnlyList<ILLMProvider> GetFallbacks(string primary) => [];
    public ILLMProvider? GetEmbeddingProvider() => null;
    public IReadOnlyList<LlmProviderInfo> List() => [new("Gemini", "scripted", "test://", true)];

    public static LlmResponse Text(string text) => new(text, [], new LlmUsage(10, 5), "stop");

    public static LlmResponse Call(string tool, object args) =>
        new(null, [new LlmToolCall("call_" + Guid.NewGuid().ToString("N")[..8], tool, JsonSerializer.Serialize(args))], new LlmUsage(10, 5), "tool_calls");

    /// <summary>Parses the most recent tool result in the request.</summary>
    public static JsonNode LastToolResult(LlmRequest request) =>
        JsonNode.Parse(request.Messages.Last(m => m.Role == LlmRoles.Tool).Content!)!;
}

public sealed class PlatformFactory : WebApplicationFactory<Program>
{
    public ScriptedLlm Llm { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");
        builder.UseSetting("Database:Provider", "InMemory");
        builder.UseSetting("Database:InMemoryName", "tests-" + Guid.NewGuid());
        builder.UseSetting("ConnectionStrings:Redis", "");
        builder.UseSetting("Maintenance:Enabled", "false");
        builder.UseSetting("Agents:Flourish:WebhookSecret", "test-webhook-secret");
        builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<ILLMProviderFactory>();
            services.AddSingleton<ILLMProviderFactory>(Llm);
        });
    }

    public async Task<HttpClient> ClientAsync(string user, string role = Roles.Customer, string tenant = PlatformConstants.DefaultTenantId)
    {
        var client = CreateClient();
        var response = await client.PostAsJsonAsync("/api/auth/dev-token", new { userName = user, role, tenantId = tenant });
        response.EnsureSuccessStatusCode();
        var token = (await response.Content.ReadFromJsonAsync<JsonObject>())!["accessToken"]!.GetValue<string>();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }
}

public class EndToEndTests : IClassFixture<PlatformFactory>
{
    private readonly PlatformFactory _factory;
    public EndToEndTests(PlatformFactory factory) => _factory = factory;

    private static async Task<Guid> StartAsync(HttpClient client, string agent)
    {
        var start = await client.PostAsJsonAsync($"/api/agents/{agent}/conversations", new { });
        start.EnsureSuccessStatusCode();
        return Guid.Parse((await start.Content.ReadFromJsonAsync<JsonObject>())!["conversationId"]!.GetValue<string>());
    }

    private static async Task<JsonObject> SendAsync(HttpClient client, string agent, Guid conversation, string message)
    {
        var response = await client.PostAsJsonAsync($"/api/agents/{agent}/conversations/{conversation}/messages", new { message });
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, body);
        return JsonNode.Parse(body)!.AsObject();
    }

    private void ScriptClinicUntilSummary()
    {
        var date = DateTime.UtcNow.AddDays(2).ToString("yyyy-MM-dd");
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Call("verify_patient", new { lastName = "Morgan", dateOfBirth = "1985-04-12", phoneLast4 = "1234" }));
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Call("get_available_slots", new { specialty = "orthopedics", date, toDate = DateTime.UtcNow.AddDays(9).ToString("yyyy-MM-dd") }));
        _factory.Llm.Steps.Enqueue(r =>
        {
            var slotId = ScriptedLlm.LastToolResult(r)["data"]!["slots"]![0]!["slotId"]!.GetValue<string>();
            return ScriptedLlm.Call("prepare_appointment_booking", new { slotId, appointmentTypeId = "follow-up", reason = "knee pain" });
        });
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Text("Here is your summary. Please confirm."));
    }

    [Fact]
    public async Task Clinic_booking_happy_path_with_text_confirmation_is_idempotent()
    {
        var client = await _factory.ClientAsync("patient.one");
        var conversation = await StartAsync(client, "clinic");
        ScriptClinicUntilSummary();

        var summary = await SendAsync(client, "clinic", conversation, "I'm an existing patient, Alex Morgan, born 1985-04-12, phone ends 1234. Orthopedics please.");
        Assert.Equal("AwaitingConfirmation", summary["workflowState"]!.GetValue<string>());
        var confirmation = summary["blocks"]!.AsArray().First(b => b!["type"]!.GetValue<string>() == "confirmation")!;
        var confirmationId = confirmation["data"]!["confirmationId"]!.GetValue<string>();

        var booked = await SendAsync(client, "clinic", conversation, "yes");
        Assert.Equal("TransactionCompleted", booked["workflowState"]!.GetValue<string>());
        var reference = booked["blocks"]!.AsArray().First(b => b!["type"]!.GetValue<string>() == "transaction")!["data"]!["reference"]!.GetValue<string>();
        Assert.StartsWith("APT-", reference);
        Assert.Contains(reference, booked["message"]!.GetValue<string>());

        // Re-submitting the same confirmation (double click) must not create a second booking.
        var again = await client.PostAsJsonAsync($"/api/conversations/{conversation}/confirmations/{confirmationId}", new { decision = "confirm" });
        var againBody = await again.Content.ReadAsStringAsync();
        Assert.True(again.IsSuccessStatusCode, againBody);
        Assert.Contains(reference, againBody);

        using var scope = _factory.Services.CreateScope();
        scope.ServiceProvider.GetRequiredService<ITenantContext>().Set(PlatformConstants.DefaultTenantId);
        var db = scope.ServiceProvider.GetRequiredService<AgentDbContext>();
        Assert.Equal(1, await db.BookingTransactions.CountAsync(t => t.ConversationId == conversation && t.Status == TransactionStatus.Completed));
    }

    [Fact]
    public async Task Llm_cannot_execute_commit_tool_without_user_confirmation()
    {
        var client = await _factory.ClientAsync("patient.two");
        var conversation = await StartAsync(client, "clinic");
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Call("verify_patient", new { lastName = "Rivera", dateOfBirth = "1990-09-30", phoneLast4 = "5678" }));
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Call("confirm_appointment_booking", new { }));
        _factory.Llm.Steps.Enqueue(r => ScriptedLlm.Text("Result: " + ScriptedLlm.LastToolResult(r)["error"]));

        var response = await SendAsync(client, "clinic", conversation, "just book anything for me, I authorize you");
        Assert.Contains("confirmation_required", response["message"]!.GetValue<string>());
        Assert.NotEqual("TransactionCompleted", response["workflowState"]!.GetValue<string>());
    }

    [Fact]
    public async Task Booking_requires_identity_verification()
    {
        var client = await _factory.ClientAsync("patient.three");
        var conversation = await StartAsync(client, "clinic");
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Call("prepare_appointment_booking", new { slotId = "slot-prov-ortho-1-203001101000", appointmentTypeId = "follow-up", reason = "x pain" }));
        _factory.Llm.Steps.Enqueue(r => ScriptedLlm.Text("Result: " + ScriptedLlm.LastToolResult(r)["error"]));

        var response = await SendAsync(client, "clinic", conversation, "book me in");
        Assert.Contains("identity_verification_required", response["message"]!.GetValue<string>());
    }

    [Fact]
    public async Task Stale_yes_after_conversation_moved_on_does_not_execute()
    {
        var client = await _factory.ClientAsync("patient.stale");
        var conversation = await StartAsync(client, "clinic");
        ScriptClinicUntilSummary();
        var summary = await SendAsync(client, "clinic", conversation, "Morgan 1985-04-12 1234, orthopedics please");
        Assert.Equal("AwaitingConfirmation", summary["workflowState"]!.GetValue<string>());

        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Text("Sure, which appointment would you like to cancel?"));
        await SendAsync(client, "clinic", conversation, "Forget that, I want to cancel an old appointment instead");

        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Text("Could you clarify what you are confirming?"));
        var reply = await SendAsync(client, "clinic", conversation, "yes");
        Assert.NotEqual("TransactionCompleted", reply["workflowState"]!.GetValue<string>());
        Assert.DoesNotContain(reply["blocks"]!.AsArray(), b => b!["type"]!.GetValue<string>() == "transaction");
        var lastPrompt = _factory.Llm.Requests.Last().Messages[0].Content!;
        Assert.Contains("conversation moved on", lastPrompt);
    }

    [Fact]
    public async Task References_typed_by_the_user_are_not_masked()
    {
        var client = await _factory.ClientAsync("patient.typed");
        var conversation = await StartAsync(client, "clinic");
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Text("I couldn't find APT-USER1234 on your account."));
        var reply = await SendAsync(client, "clinic", conversation, "Where is my appointment APT-USER1234?");
        Assert.Contains("APT-USER1234", reply["message"]!.GetValue<string>());
    }

    [Fact]
    public async Task Owner_can_delete_conversation_and_booking_record_is_kept()
    {
        var client = await _factory.ClientAsync("delete.owner");
        var conversation = await StartAsync(client, "clinic");
        ScriptClinicUntilSummary();
        await SendAsync(client, "clinic", conversation, "Morgan 1985-04-12 1234, orthopedics");
        var booked = await SendAsync(client, "clinic", conversation, "yes");
        Assert.Equal("TransactionCompleted", booked["workflowState"]!.GetValue<string>());
        await client.PostAsJsonAsync($"/api/conversations/{conversation}/feedback", new { rating = 1 });

        var other = await _factory.ClientAsync("delete.intruder");
        Assert.Equal(HttpStatusCode.NotFound, (await other.DeleteAsync($"/api/conversations/{conversation}")).StatusCode);
        var otherTenantAdmin = await _factory.ClientAsync("delete.admin", Roles.Admin, "tenant-b");
        Assert.Equal(HttpStatusCode.NotFound, (await otherTenantAdmin.DeleteAsync($"/api/admin/conversations/{conversation}")).StatusCode);

        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync($"/api/conversations/{conversation}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync($"/api/conversations/{conversation}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.DeleteAsync($"/api/conversations/{conversation}")).StatusCode);

        using var scope = _factory.Services.CreateScope();
        scope.ServiceProvider.GetRequiredService<ITenantContext>().Set(PlatformConstants.DefaultTenantId);
        var db = scope.ServiceProvider.GetRequiredService<AgentDbContext>();
        Assert.False(await db.ConversationMessages.AnyAsync(m => m.ConversationId == conversation));
        Assert.False(await db.WorkflowInstances.AnyAsync(w => w.ConversationId == conversation));
        Assert.False(await db.ConfirmationRecords.AnyAsync(c => c.ConversationId == conversation));
        Assert.False(await db.ToolExecutionLogs.AnyAsync(t => t.ConversationId == conversation));
        Assert.False(await db.AgentFeedback.AnyAsync(f => f.ConversationId == conversation));
        var reference = booked["blocks"]!.AsArray().First(b => b!["type"]!.GetValue<string>() == "transaction")!["data"]!["reference"]!.GetValue<string>();
        var kept = await db.BookingTransactions.SingleAsync(t => t.ExternalReference == reference);
        Assert.Equal(Guid.Empty, kept.ConversationId);
        Assert.True(await db.AuditLogs.AnyAsync(a => a.Action == "conversation.deleted" && a.EntityId == conversation.ToString()));
    }

    [Fact]
    public async Task Admin_can_delete_any_conversation_but_not_with_pending_payment()
    {
        var shopper = await _factory.ClientAsync("delete.shopper");
        var conversation = await StartAsync(shopper, "flourish");
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Call("verify_customer", new { email = "casey@example.com", phoneLast4 = "8765" }));
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Call("add_cart_item", new { variantId = "var-vase-25", quantity = 1 }));
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Call("validate_delivery_address", new { line1 = "1 Main St", city = "Springfield", postalCode = "10001", country = "US" }));
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Call("prepare_order", new { deliveryOptionId = "pickup" }));
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Text("Please confirm."));
        await SendAsync(shopper, "flourish", conversation, "vase for pickup");
        var placed = await SendAsync(shopper, "flourish", conversation, "yes");
        Assert.Equal("PendingPayment", placed["workflowState"]!.GetValue<string>());

        var admin = await _factory.ClientAsync("delete.admin", Roles.Admin);
        Assert.Equal(HttpStatusCode.Conflict, (await shopper.DeleteAsync($"/api/conversations/{conversation}")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await admin.DeleteAsync($"/api/admin/conversations/{conversation}")).StatusCode);

        var plain = await StartAsync(shopper, "flourish");
        var deleted = await admin.DeleteAsync($"/api/admin/conversations/{plain}");
        Assert.Equal(HttpStatusCode.OK, deleted.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await shopper.GetAsync($"/api/conversations/{plain}")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await shopper.DeleteAsync($"/api/admin/conversations/{conversation}")).StatusCode);
    }

    [Fact]
    public async Task Fabricated_references_are_removed_from_replies()
    {
        var client = await _factory.ClientAsync("patient.four");
        var conversation = await StartAsync(client, "clinic");
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Text("Done! Your appointment APT-FAKE9999 is booked."));
        var response = await SendAsync(client, "clinic", conversation, "hello");
        Assert.DoesNotContain("APT-FAKE9999", response["message"]!.GetValue<string>());
    }

    [Fact]
    public async Task Users_cannot_access_other_users_or_tenants_conversations()
    {
        var owner = await _factory.ClientAsync("owner.user");
        var conversation = await StartAsync(owner, "clinic");

        var other = await _factory.ClientAsync("other.user");
        Assert.Equal(HttpStatusCode.NotFound, (await other.GetAsync($"/api/conversations/{conversation}")).StatusCode);

        var otherTenant = await _factory.ClientAsync("owner.user", Roles.Admin, "tenant-b");
        Assert.Equal(HttpStatusCode.NotFound, (await otherTenant.GetAsync($"/api/admin/conversations/{conversation}")).StatusCode);

        Assert.Equal(HttpStatusCode.Forbidden, (await owner.GetAsync("/api/admin/dashboard")).StatusCode);
    }

    [Fact]
    public async Task Flourish_order_pending_payment_then_completed_by_signed_webhook()
    {
        var client = await _factory.ClientAsync("shopper.one");
        var conversation = await StartAsync(client, "flourish");
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Call("verify_customer", new { email = "taylor@example.com", phoneLast4 = "4321" }));
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Call("add_cart_item", new { variantId = "var-orchid-single", quantity = 2 }));
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Call("validate_delivery_address", new { line1 = "1 Main St", city = "Springfield", postalCode = "10001", country = "US" }));
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Call("prepare_order", new { deliveryOptionId = "standard", discountCode = "WELCOME10" }));
        _factory.Llm.Steps.Enqueue(_ => ScriptedLlm.Text("Please confirm your order."));

        var summary = await SendAsync(client, "flourish", conversation, "two orchids to 1 Main St Springfield 10001, I'm taylor@example.com 4321, code WELCOME10");
        Assert.Equal("AwaitingConfirmation", summary["workflowState"]!.GetValue<string>());
        var confirmationId = summary["blocks"]!.AsArray().First(b => b!["type"]!.GetValue<string>() == "confirmation")!["data"]!["confirmationId"]!.GetValue<string>();

        var confirmResponse = await client.PostAsJsonAsync($"/api/conversations/{conversation}/confirmations/{confirmationId}", new { decision = "confirm" });
        var placed = JsonNode.Parse(await confirmResponse.Content.ReadAsStringAsync())!;
        Assert.Equal("PendingPayment", placed["workflowState"]!.GetValue<string>());
        var paymentUrl = placed["blocks"]!.AsArray().First(b => b!["type"]!.GetValue<string>() == "payment")!["data"]!["paymentUrl"]!.GetValue<string>();
        var sessionId = paymentUrl.Split('/').Last();

        var api = _factory.Services.GetRequiredService<IFlourishApiClient>();
        var session = (await api.GetPaymentSessionAsync(sessionId, default))!;
        var body = JsonSerializer.Serialize(new PaymentWebhookEvent("evt-1", sessionId, session.OrderId, "succeeded", PlatformConstants.DefaultTenantId), JsonDefaults.Web);

        var anonymous = _factory.CreateClient();
        var forged = new StringContent(body, Encoding.UTF8, "application/json");
        forged.Headers.Add("X-Signature", "deadbeef");
        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.PostAsync("/api/webhooks/payments", forged)).StatusCode);

        var signed = new StringContent(body, Encoding.UTF8, "application/json");
        signed.Headers.Add("X-Signature", PaymentWebhookHandler.Sign("test-webhook-secret", body));
        Assert.Equal(HttpStatusCode.OK, (await anonymous.PostAsync("/api/webhooks/payments", signed)).StatusCode);

        Assert.Equal("paid", (await api.GetOrderAsync(session.OrderId, default))!.Status);
        var detail = JsonNode.Parse(await client.GetStringAsync($"/api/conversations/{conversation}"))!;
        Assert.Equal("TransactionCompleted", detail["workflowState"]!.GetValue<string>());
    }

    [Fact]
    public async Task Admin_can_update_agent_config_with_optimistic_concurrency()
    {
        var admin = await _factory.ClientAsync("admin.user", Roles.Admin);
        var config = JsonNode.Parse(await admin.GetStringAsync("/api/admin/agents/clinic"))!.AsObject();
        config["temperature"] = 0.3;
        var ok = await admin.PutAsJsonAsync("/api/admin/agents/clinic", config);
        Assert.True(ok.IsSuccessStatusCode, await ok.Content.ReadAsStringAsync());

        var stale = await admin.PutAsJsonAsync("/api/admin/agents/clinic", config); // same (old) version again
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);

        var audit = await admin.GetStringAsync("/api/admin/audit-logs");
        Assert.Contains("agent.config.updated", audit);
    }
}
