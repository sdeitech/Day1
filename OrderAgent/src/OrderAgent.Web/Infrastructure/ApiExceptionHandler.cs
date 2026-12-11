using Anthropic.Exceptions;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Mvc;
using OrderAgent.Web.Agent;
using OrderAgent.Web.Models;

namespace OrderAgent.Web.Infrastructure;

/// <summary>Maps known exceptions to RFC 7807 problem responses the UI can show.</summary>
public class ApiExceptionHandler(IProblemDetailsService problems, ILogger<ApiExceptionHandler> logger) : IExceptionHandler
{
    private const string KeyHelp =
        "Claude API key is missing or invalid. Set it with: dotnet user-secrets set \"Anthropic:ApiKey\" \"<your-key>\" (in src/OrderAgent.Web), then restart.";

    public async ValueTask<bool> TryHandleAsync(HttpContext http, Exception ex, CancellationToken ct)
    {
        var (status, title, detail) = ex switch
        {
            ConversationNotFoundException => (StatusCodes.Status404NotFound, "Conversation not found", ex.Message),
            ConversationConflictException => (StatusCodes.Status409Conflict, "Conversation conflict", ex.Message),
            OrderRuleException => (StatusCodes.Status422UnprocessableEntity, "Order rule violated", ex.Message),

            // Claude API failures, most specific first. Raw details are logged, not returned.
            AnthropicUnauthorizedException => (StatusCodes.Status502BadGateway, "AI authentication failed", KeyHelp),
            AnthropicRateLimitException => (StatusCodes.Status429TooManyRequests, "AI rate limit", "Too many requests to Claude. Try again in a moment."),
            AnthropicOverloadedException => (StatusCodes.Status503ServiceUnavailable, "AI overloaded", "Claude is busy right now. Try again in a moment."),
            AnthropicApiException => (StatusCodes.Status502BadGateway, "AI service error", "Claude returned an error. Check the server log."),
            AnthropicIOException => (StatusCodes.Status504GatewayTimeout, "AI unreachable", "Could not reach the Claude API. Check your internet/proxy."),
            AnthropicException => (StatusCodes.Status502BadGateway, "AI not configured", KeyHelp),
            TaskCanceledException when !ct.IsCancellationRequested
                => (StatusCodes.Status504GatewayTimeout, "AI timeout", "Claude took too long to respond. Try again."),

            _ => (0, "", ""),
        };

        if (status == 0) return false; // default handler produces a 500

        if (status >= 500) logger.LogError(ex, "Request failed: {Title}", title);
        else logger.LogInformation("Request rejected: {Title} - {Detail}", title, detail);

        http.Response.StatusCode = status;
        return await problems.TryWriteAsync(new ProblemDetailsContext
        {
            HttpContext = http,
            Exception = ex,
            ProblemDetails = new ProblemDetails { Status = status, Title = title, Detail = detail },
        });
    }
}
