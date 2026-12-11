using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;
using OrderBookingAgent.AI;
using OrderBookingAgent.Application.Common;

namespace OrderBookingAgent.API.Infrastructure;

public static class ApiErrors
{
    public static int StatusFor(string code) => code switch
    {
        ErrorCodes.SessionNotFound or ErrorCodes.DraftNotFound or ErrorCodes.OrderNotFound or ErrorCodes.ProductNotFound or ErrorCodes.CustomerNotFound => StatusCodes.Status404NotFound,
        ErrorCodes.ValidationFailed or ErrorCodes.InvalidQuantity or ErrorCodes.TooManyLines or ErrorCodes.EmptyOrder => StatusCodes.Status400BadRequest,
        ErrorCodes.MissingInformation or ErrorCodes.ConfirmationRequired or ErrorCodes.SummaryNotPresented or ErrorCodes.AddressNotServiceable => StatusCodes.Status422UnprocessableEntity,
        _ => StatusCodes.Status409Conflict // version mismatch, price change, stock, duplicates, concurrency, invalid transitions
    };

    public static ObjectResult Problem(ControllerBase controller, ServiceError error)
    {
        var status = StatusFor(error.Code);
        var problem = new ProblemDetails
        {
            Status = status,
            Title = error.Code,
            Detail = error.Message,
            Type = $"https://httpstatuses.io/{status}"
        };
        problem.Extensions["errorCode"] = error.Code;
        if (error.Details is { Count: > 0 }) problem.Extensions["details"] = error.Details;
        problem.Extensions["traceId"] = controller.HttpContext.TraceIdentifier;
        return new ObjectResult(problem) { StatusCode = status };
    }
}

/// <summary>Converts unhandled exceptions to RFC 7807 problem details without leaking internals.</summary>
public sealed class GlobalExceptionHandler(ILogger<GlobalExceptionHandler> logger, IProblemDetailsService problemDetails) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
        var (status, title) = exception switch
        {
            SessionNotFoundException => (StatusCodes.Status404NotFound, ErrorCodes.SessionNotFound),
            BadHttpRequestException => (StatusCodes.Status400BadRequest, "BAD_REQUEST"),
            OperationCanceledException when httpContext.RequestAborted.IsCancellationRequested => (499, "CLIENT_CLOSED_REQUEST"),
            _ => (StatusCodes.Status500InternalServerError, "INTERNAL_ERROR")
        };

        if (status >= 500) logger.LogError(exception, "Unhandled exception for {Path}", httpContext.Request.Path);

        httpContext.Response.StatusCode = status;
        return await problemDetails.TryWriteAsync(new ProblemDetailsContext
        {
            HttpContext = httpContext,
            Exception = exception,
            ProblemDetails = new ProblemDetails
            {
                Status = status,
                Title = title,
                Detail = status >= 500 ? "An unexpected error occurred. No order was placed." : exception.Message,
                Extensions = { ["errorCode"] = title, ["traceId"] = httpContext.TraceIdentifier }
            }
        });
    }
}
