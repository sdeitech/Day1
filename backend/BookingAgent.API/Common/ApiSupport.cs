using System.Security.Claims;
using BookingAgent.Application.Common;
using BookingAgent.Domain.Enums;
using FluentValidation;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;

namespace BookingAgent.API.Common;

public static class ClaimsExtensions
{
    public static UserContext ToContext(this ClaimsPrincipal p)
    {
        var sub = p.FindFirstValue("sub") ?? p.FindFirstValue(ClaimTypes.NameIdentifier);
        if (!Guid.TryParse(sub, out var id)) throw new UnauthorizedAccessException("Invalid token subject.");
        var role = Enum.TryParse<UserRole>(p.FindFirstValue(ClaimTypes.Role), true, out var r) ? r : UserRole.Customer;
        return new UserContext(id, role, p.FindFirstValue("tz") ?? "UTC");
    }
}

public abstract class ApiController : ControllerBase
{
    protected UserContext Ctx => User.ToContext();

    protected IActionResult ToResponse<T>(Result<T> r, int successStatus = 200)
    {
        if (r.IsSuccess) return successStatus == 201 ? StatusCode(201, r.Value) : Ok(r.Value);
        return Problem(r.Error!);
    }

    protected IActionResult Problem(OperationError e)
    {
        var status = e.Code switch
        {
            ErrorCodes.NotFound => 404,
            ErrorCodes.Forbidden => 403,
            ErrorCodes.Unauthorized => 401,
            ErrorCodes.Conflict or ErrorCodes.Duplicate or ErrorCodes.Unavailable or ErrorCodes.NotConfirmed => 409,
            ErrorCodes.PaymentFailed => 402,
            ErrorCodes.Expired => 410,
            _ => 400
        };
        var pd = new ProblemDetails { Status = status, Title = e.Code, Detail = e.Message };
        pd.Extensions["code"] = e.Code;
        pd.Extensions["issues"] = e.Issues;
        return new ObjectResult(pd) { StatusCode = status, ContentTypes = { "application/problem+json" } };
    }

    protected async Task<IActionResult?> ValidateAsync<T>(IValidator<T> validator, T model, CancellationToken ct)
    {
        var res = await validator.ValidateAsync(model, ct);
        if (res.IsValid) return null;
        var issues = res.Errors.Select(e => new ValidationIssue("INVALID", e.PropertyName, e.ErrorMessage)).ToList();
        return Problem(new OperationError { Code = ErrorCodes.ValidationFailed, Message = issues[0].Message, Issues = issues });
    }
}

/// <summary>Maps unhandled exceptions to safe ProblemDetails (no stack traces or internals leak to clients).</summary>
public sealed class GlobalExceptionHandler : IExceptionHandler
{
    private readonly ILogger<GlobalExceptionHandler> _log;
    public GlobalExceptionHandler(ILogger<GlobalExceptionHandler> log) => _log = log;

    public async ValueTask<bool> TryHandleAsync(HttpContext ctx, Exception ex, CancellationToken ct)
    {
        var (status, code, msg) = ex switch
        {
            UnauthorizedAccessException => (401, ErrorCodes.Unauthorized, "You are not authorized."),
            BadHttpRequestException => (400, ErrorCodes.ValidationFailed, "The request could not be read."),
            OperationCanceledException => (499, "CANCELLED", "The request was cancelled."),
            _ => (500, "INTERNAL_ERROR", "Something went wrong on our side. Please try again.")
        };
        if (status >= 500) _log.LogError(ex, "Unhandled exception. TraceId={TraceId}", ctx.TraceIdentifier);
        var pd = new ProblemDetails { Status = status, Title = code, Detail = msg };
        pd.Extensions["code"] = code;
        pd.Extensions["traceId"] = ctx.TraceIdentifier;
        ctx.Response.StatusCode = status;
        await ctx.Response.WriteAsJsonAsync(pd, ct);
        return true;
    }
}

public sealed class CorrelationIdMiddleware
{
    private const string Header = "X-Correlation-Id";
    private readonly RequestDelegate _next;
    public CorrelationIdMiddleware(RequestDelegate next) => _next = next;

    public async Task Invoke(HttpContext ctx)
    {
        var id = ctx.Request.Headers[Header].FirstOrDefault();
        if (string.IsNullOrWhiteSpace(id) || id.Length > 64) id = Guid.NewGuid().ToString("N");
        ctx.TraceIdentifier = id;
        ctx.Response.Headers[Header] = id;
        using (Serilog.Context.LogContext.PushProperty("CorrelationId", id)) await _next(ctx);
    }
}

public sealed class SecurityHeadersMiddleware
{
    private readonly RequestDelegate _next;
    public SecurityHeadersMiddleware(RequestDelegate next) => _next = next;

    public Task Invoke(HttpContext ctx)
    {
        var h = ctx.Response.Headers;
        h["X-Content-Type-Options"] = "nosniff";
        h["X-Frame-Options"] = "DENY";
        h["Referrer-Policy"] = "no-referrer";
        h["Cache-Control"] = "no-store";
        if (!ctx.Request.Path.StartsWithSegments("/swagger")) h["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'";
        return _next(ctx);
    }
}
