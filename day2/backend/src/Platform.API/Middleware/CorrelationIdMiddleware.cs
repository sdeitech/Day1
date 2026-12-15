using Microsoft.AspNetCore.Http;

namespace Platform.API.Middleware;

/// <summary>Propagates a caller-supplied correlation id (or the ASP.NET trace id) to logs and the response.</summary>
public sealed class CorrelationIdMiddleware
{
    public const string HeaderName = "X-Correlation-Id";

    private readonly RequestDelegate _next;

    public CorrelationIdMiddleware(RequestDelegate next) => _next = next;

    public async Task InvokeAsync(HttpContext context)
    {
        var correlationId = context.Request.Headers.TryGetValue(HeaderName, out var header) &&
                            !string.IsNullOrWhiteSpace(header)
            ? header.ToString()
            : context.TraceIdentifier;

        if (correlationId.Length > 100)
        {
            correlationId = correlationId[..100];
        }

        context.TraceIdentifier = correlationId;
        context.Response.OnStarting(() =>
        {
            context.Response.Headers[HeaderName] = correlationId;
            return Task.CompletedTask;
        });

        await _next(context);
    }
}
