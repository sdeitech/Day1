using System.Net;
using System.Text.Json;
using Agent.Flourish;
using Agent.Flourish.Integration;
using Agent.Shared.Common;
using Microsoft.Extensions.Options;

namespace Agent.API.Endpoints;

public static class PaymentEndpoints
{
    public static void MapPaymentEndpoints(this WebApplication app)
    {
        // Verified provider webhook (HMAC signature in X-Signature header over the raw body).
        app.MapPost("/api/webhooks/payments", async (HttpRequest request, PaymentWebhookHandler handler, CancellationToken ct) =>
        {
            using var reader = new StreamReader(request.Body);
            var body = await reader.ReadToEndAsync(ct);
            if (body.Length > 16_384) return Results.StatusCode(413);
            return await handler.HandleAsync(body, request.Headers["X-Signature"], ct) switch
            {
                WebhookOutcome.InvalidSignature => Results.Unauthorized(),
                WebhookOutcome.Invalid => Results.BadRequest(),
                _ => Results.Ok(),
            };
        }).AllowAnonymous().RequireRateLimiting("webhook").WithTags("Payments");

        // SIMULATED hosted payment page – only when the Flourish integration runs in Mock mode outside Production.
        var flourishMode = app.Configuration[$"{FlourishOptions.Section}:Mode"] ?? "Mock";
        if (app.Environment.IsProduction() || !flourishMode.Equals("Mock", StringComparison.OrdinalIgnoreCase)) return;

        app.MapGet("/mock-payments/{sessionId}", async (string sessionId, IFlourishApiClient api, CancellationToken ct) =>
        {
            var session = await api.GetPaymentSessionAsync(sessionId, ct);
            if (session is null) return Results.NotFound();
            var amount = WebUtility.HtmlEncode($"{session.Amount:0.00} {session.Currency}");
            var id = WebUtility.HtmlEncode(session.SessionId);
            var html = $$"""
                <!doctype html><html><head><meta charset="utf-8"><title>Demo payment</title>
                <style>body{font-family:system-ui;max-width:460px;margin:60px auto;padding:24px;border:1px solid #ddd;border-radius:12px}
                .demo{background:#fff3cd;padding:8px 12px;border-radius:6px}button{padding:12px 18px;margin:8px 8px 0 0;border-radius:8px;border:0;cursor:pointer}
                .ok{background:#198754;color:#fff}.fail{background:#dc3545;color:#fff}</style></head><body>
                <p class="demo"><strong>DEMO PAYMENT PAGE</strong> – simulated provider. No card data is collected and no money moves.</p>
                <h2>Pay {{amount}}</h2><p>Order {{WebUtility.HtmlEncode(session.OrderId)}} · Session {{id}} · Status: {{WebUtility.HtmlEncode(session.Status)}}</p>
                <form method="post" action="/mock-payments/{{id}}/complete"><button class="ok" name="status" value="succeeded">Simulate successful payment</button>
                <button class="fail" name="status" value="failed">Simulate failed payment</button></form></body></html>
                """;
            return Results.Content(html, "text/html");
        }).AllowAnonymous().ExcludeFromDescription();

        app.MapPost("/mock-payments/{sessionId}/complete", async (string sessionId, HttpRequest request, IFlourishApiClient api,
            PaymentWebhookHandler handler, IOptions<FlourishOptions> options, CancellationToken ct) =>
        {
            var form = await request.ReadFormAsync(ct);
            var status = form["status"].ToString() == "succeeded" ? "succeeded" : "failed";
            var session = await api.GetPaymentSessionAsync(sessionId, ct);
            if (session is null || session.Status != "open") return Results.Content("<p>This payment session is no longer open.</p>", "text/html");
            await api.SetPaymentSessionStatusAsync(sessionId, status, ct);

            // The simulated provider signs its webhook exactly like a real provider would.
            var body = JsonSerializer.Serialize(new PaymentWebhookEvent($"evt_{Guid.NewGuid():N}", session.SessionId, session.OrderId, status, session.TenantId), JsonDefaults.Web);
            var outcome = await handler.HandleAsync(body, PaymentWebhookHandler.Sign(options.Value.WebhookSecret!, body), ct);
            var text = status == "succeeded" && outcome == WebhookOutcome.Processed
                ? "Payment successful (DEMO). You can close this tab and return to the chat."
                : "Payment failed (DEMO). Return to the chat to try again.";
            return Results.Content($"<!doctype html><html><body style=\"font-family:system-ui;max-width:460px;margin:60px auto\"><h2>{text}</h2></body></html>", "text/html");
        }).AllowAnonymous().DisableAntiforgery().ExcludeFromDescription();
    }
}
