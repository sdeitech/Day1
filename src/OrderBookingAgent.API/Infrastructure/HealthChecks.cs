using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using OrderBookingAgent.Application.Agent;
using OrderBookingAgent.Infrastructure.Persistence;

namespace OrderBookingAgent.API.Infrastructure;

public sealed class DatabaseHealthCheck(OrderBookingDbContext db) : IHealthCheck
{
    public async Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken = default)
    {
        try
        {
            var canConnect = await db.Database.CanConnectAsync(cancellationToken);
            var products = canConnect ? await db.Products.CountAsync(cancellationToken) : 0;
            return canConnect
                ? HealthCheckResult.Healthy($"{db.Database.ProviderName} reachable", new Dictionary<string, object> { ["products"] = products })
                : HealthCheckResult.Unhealthy("Database unreachable");
        }
        catch (Exception ex)
        {
            return HealthCheckResult.Unhealthy("Database check failed", ex);
        }
    }
}

public sealed class AiProviderHealthCheck(IServiceScopeFactory scopes) : IHealthCheck
{
    public Task<HealthCheckResult> CheckHealthAsync(HealthCheckContext context, CancellationToken cancellationToken = default)
    {
        using var scope = scopes.CreateScope();
        var info = scope.ServiceProvider.GetRequiredService<IAgentChatService>().Provider;
        var data = new Dictionary<string, object> { ["provider"] = info.Provider, ["model"] = info.Model, ["isMock"] = info.IsMock };
        // Mock is "Degraded" so it is visible that no live LLM is configured; the app still works end to end.
        return Task.FromResult(info.IsMock
            ? HealthCheckResult.Degraded(info.Description, data: data)
            : HealthCheckResult.Healthy(info.Description, data));
    }
}

public static class HealthResponseWriter
{
    public static Task WriteAsync(HttpContext context, HealthReport report)
    {
        context.Response.ContentType = "application/json";
        var payload = new
        {
            status = report.Status.ToString(),
            totalDurationMs = report.TotalDuration.TotalMilliseconds,
            checks = report.Entries.ToDictionary(e => e.Key, e => new
            {
                status = e.Value.Status.ToString(),
                description = e.Value.Description,
                data = e.Value.Data
            })
        };
        return context.Response.WriteAsync(JsonSerializer.Serialize(payload, new JsonSerializerOptions(JsonSerializerDefaults.Web) { WriteIndented = true }));
    }
}
