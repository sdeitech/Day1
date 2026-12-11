using System.Diagnostics;
using Agent.Application.Abstractions;
using Agent.Domain.Exceptions;
using Agent.Shared.Common;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Serilog.Context;

namespace Agent.API.Infrastructure;

public static class Middleware
{
    /// <summary>Correlation id: accepted from the caller (if well-formed) or generated; echoed back and logged.</summary>
    public static IApplicationBuilder UseCorrelationId(this IApplicationBuilder app) => app.Use(async (context, next) =>
    {
        var incoming = context.Request.Headers[PlatformConstants.CorrelationIdHeader].ToString();
        var id = !string.IsNullOrEmpty(incoming) && incoming.Length <= 64 && incoming.All(c => char.IsLetterOrDigit(c) || c == '-')
            ? incoming : Activity.Current?.TraceId.ToString() ?? Guid.NewGuid().ToString("N");
        context.TraceIdentifier = id;
        context.Response.Headers[PlatformConstants.CorrelationIdHeader] = id;
        Activity.Current?.SetTag("correlation.id", id);
        using (LogContext.PushProperty("CorrelationId", id))
            await next();
    });

    public static IApplicationBuilder UseSecurityHeaders(this IApplicationBuilder app) => app.Use(async (context, next) =>
    {
        var headers = context.Response.Headers;
        headers["X-Content-Type-Options"] = "nosniff";
        headers["X-Frame-Options"] = "DENY";
        headers["Referrer-Policy"] = "no-referrer";
        headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()";
        headers["Cross-Origin-Opener-Policy"] = "same-origin";
        if (!context.Request.Path.StartsWithSegments("/mock-payments") && !context.Request.Path.StartsWithSegments("/openapi"))
            headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'";
        await next();
    });

    /// <summary>Binds the tenant from the validated token. Fails closed: authenticated users without a tenant are rejected.</summary>
    public static IApplicationBuilder UseTenantResolution(this IApplicationBuilder app) => app.Use(async (context, next) =>
    {
        if (context.User.Identity?.IsAuthenticated == true)
        {
            var tenantId = context.User.FindFirst(PlatformConstants.TenantClaim)?.Value;
            if (string.IsNullOrWhiteSpace(tenantId))
            {
                context.Response.StatusCode = StatusCodes.Status403Forbidden;
                await context.Response.WriteAsJsonAsync(new ProblemDetails { Title = "Tenant claim missing", Status = 403 });
                return;
            }
            context.RequestServices.GetRequiredService<ITenantContext>().Set(tenantId);
            context.RequestServices.GetRequiredService<PrincipalHolder>().Principal = context.User;
        }
        await next();
    });
}

/// <summary>Maps exceptions to RFC 7807 problem details without leaking internals.</summary>
public sealed class ProblemExceptionHandler(ILogger<ProblemExceptionHandler> logger) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(HttpContext context, Exception exception, CancellationToken ct)
    {
        var (status, title, detail) = Map(exception);
        if (status >= 500) logger.LogError(exception, "Unhandled exception");
        else logger.LogInformation("Request failed with {Status}: {Message}", status, exception.Message);

        context.Response.StatusCode = status;
        await context.Response.WriteAsJsonAsync(new ProblemDetails
        {
            Status = status, Title = title, Detail = detail,
            Extensions = { ["traceId"] = context.TraceIdentifier, ["code"] = (exception as DomainException)?.Code },
        }, ct);
        return true;
    }

    public static (int Status, string Title, string? Detail) Map(Exception exception) => exception switch
    {
        NotFoundException e => (404, "Not found", e.Message),
        ForbiddenException e => (403, "Forbidden", e.Message),
        ValidationException e => (400, "Validation failed", e.Message),
        ConflictException e => (409, "Conflict", e.Message),
        WorkflowTransitionException e => (409, "Workflow conflict", e.Message),
        DomainException { Code: "usage_limit_exceeded" } e => (429, "Usage limit exceeded", e.Message),
        DomainException e => (400, "Request rejected", e.Message),
        DbUpdateConcurrencyException => (409, "Concurrent update", "The data was changed by another request. Reload and try again."),
        LlmProviderException => (503, "AI service unavailable", "The AI service is temporarily unavailable."),
        BadHttpRequestException e => (400, "Bad request", e.Message),
        OperationCanceledException => (499, "Request cancelled", null),
        _ => (500, "Unexpected error", "An unexpected error occurred. Use the trace id when contacting support."),
    };
}
