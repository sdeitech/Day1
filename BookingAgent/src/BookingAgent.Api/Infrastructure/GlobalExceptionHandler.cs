using BookingAgent.Core.Common;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;

namespace BookingAgent.Api.Infrastructure;

/// <summary>Single place that turns exceptions into typed ProblemDetails responses. Internals are never exposed.</summary>
public sealed class GlobalExceptionHandler(ILogger<GlobalExceptionHandler> logger) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(HttpContext context, Exception exception, CancellationToken ct)
    {
        if (exception is OperationCanceledException && context.RequestAborted.IsCancellationRequested)
            return true; // client went away; nothing to send

        ProblemDetails problem;
        switch (exception)
        {
            case AppException app:
                if (app.StatusCode >= 500)
                    logger.LogError(exception, "Request failed: {Code}", app.Code);
                else
                    logger.LogInformation("Request rejected: {Code} {Message}", app.Code, app.Message);
                problem = new ProblemDetails { Status = app.StatusCode, Title = app.Message };
                problem.Extensions["code"] = app.Code;
                if (app is ScheduleConflictException conflict)
                    problem.Extensions["affectedAppointments"] = conflict.Affected;
                break;

            case UnauthorizedAccessException:
                problem = new ProblemDetails { Status = StatusCodes.Status401Unauthorized, Title = "Not authenticated." };
                problem.Extensions["code"] = "UNAUTHENTICATED";
                break;

            default:
                logger.LogError(exception, "Unhandled exception");
                problem = new ProblemDetails { Status = StatusCodes.Status500InternalServerError, Title = "Something went wrong. Please try again." };
                problem.Extensions["code"] = "INTERNAL_ERROR";
                break;
        }

        problem.Extensions["traceId"] = context.TraceIdentifier;
        context.Response.StatusCode = problem.Status!.Value;
        await context.Response.WriteAsJsonAsync(problem, ct);
        return true;
    }
}
