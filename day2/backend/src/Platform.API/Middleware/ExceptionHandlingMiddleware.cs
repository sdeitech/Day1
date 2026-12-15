using Microsoft.AspNetCore.Mvc;
using Platform.Shared.Primitives;

namespace Platform.API.Middleware;

/// <summary>
/// Converts expected application exceptions into consistent RFC 7807 responses. Unexpected
/// exceptions are logged and returned as a generic 500 without leaking implementation details.
/// </summary>
public sealed class ExceptionHandlingMiddleware
{
    private readonly RequestDelegate _next;
    private readonly ILogger<ExceptionHandlingMiddleware> _logger;

    public ExceptionHandlingMiddleware(RequestDelegate next, ILogger<ExceptionHandlingMiddleware> logger)
    {
        _next = next;
        _logger = logger;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await _next(context);
        }
        catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested)
        {
            // Client disconnected: nothing to write.
        }
        catch (AppException ex)
        {
            _logger.LogWarning(ex, "Handled application error {Code} for {Path}.", ex.Code, context.Request.Path);
            await WriteAsync(context, ex);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Unhandled error for {Method} {Path}.", context.Request.Method, context.Request.Path);
            await WriteProblemAsync(context, StatusCodes.Status500InternalServerError, "server_error",
                "An unexpected error occurred. The request was not completed.");
        }
    }

    private static Task WriteAsync(HttpContext context, AppException ex)
    {
        var (status, title) = ex switch
        {
            NotFoundException => (StatusCodes.Status404NotFound, "Resource not found"),
            ForbiddenException => (StatusCodes.Status403Forbidden, "Forbidden"),
            UnauthorizedException => (StatusCodes.Status401Unauthorized, "Unauthorized"),
            ConflictException => (StatusCodes.Status409Conflict, "Conflict"),
            BusinessRuleException => (StatusCodes.Status400BadRequest, "Validation failed"),
            ExternalServiceException { IsTransient: true } => (StatusCodes.Status503ServiceUnavailable,
                "AI service temporarily unavailable"),
            ExternalServiceException => (StatusCodes.Status502BadGateway, "AI provider error"),
            _ => (StatusCodes.Status400BadRequest, "Request failed")
        };

        var problem = BuildProblem(context, status, ex.Code, ex.Message, title);
        if (ex is BusinessRuleException { Errors.Count: > 0 } business)
        {
            problem.Extensions["errors"] = business.Errors;
        }

        return WriteProblemAsync(context, problem);
    }

    private static Task WriteProblemAsync(HttpContext context, int status, string code, string message) =>
        WriteProblemAsync(context, BuildProblem(context, status, code, message, "Request failed"));

    private static ProblemDetails BuildProblem(HttpContext context, int status, string code, string message,
        string title) =>
        new()
        {
            Status = status,
            Title = title,
            Detail = message,
            Instance = context.Request.Path,
            Extensions =
            {
                ["code"] = code,
                ["correlationId"] = context.TraceIdentifier,
                ["traceId"] = context.TraceIdentifier
            }
        };

    private static async Task WriteProblemAsync(HttpContext context, ProblemDetails problem)
    {
        if (context.Response.HasStarted)
        {
            return;
        }

        context.Response.Clear();
        context.Response.StatusCode = problem.Status ?? StatusCodes.Status500InternalServerError;
        context.Response.ContentType = "application/problem+json";
        await context.Response.WriteAsJsonAsync(problem);
    }
}
