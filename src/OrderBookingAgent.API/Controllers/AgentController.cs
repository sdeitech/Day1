using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using OrderBookingAgent.API.Contracts;
using OrderBookingAgent.API.Infrastructure;
using OrderBookingAgent.Application.Agent;
using OrderBookingAgent.Application.DTOs;
using OrderBookingAgent.Application.Services;
using OrderBookingAgent.Application.Sessions;

namespace OrderBookingAgent.API.Controllers;

/// <summary>Conversational order booking agent.</summary>
[ApiController]
[Route("api/agent")]
[Produces("application/json")]
public sealed class AgentController(
    IAgentChatService agent,
    SessionService sessions,
    SessionLockProvider sessionLocks,
    DraftOrderService drafts,
    OrderBookingService booking,
    ILogger<AgentController> logger) : ControllerBase
{
    /// <summary>Starts a new, isolated conversation session.</summary>
    [HttpPost("session")]
    [ProducesResponseType<CreateSessionResponse>(StatusCodes.Status201Created)]
    public async Task<IActionResult> CreateSession(CancellationToken ct)
    {
        var session = await sessions.CreateAsync(ct);
        var response = new CreateSessionResponse(session.SessionId, session.CreatedAtUtc, session.WorkflowState.ToString(), AiProviderResponse.From(agent.Provider));
        return CreatedAtAction(nameof(GetSession), new { sessionId = session.SessionId }, response);
    }

    /// <summary>Returns the remembered state of a session: customer, items, draft, pending confirmation and history.</summary>
    [HttpGet("session/{sessionId}")]
    [ProducesResponseType<SessionStateResponse>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetSession(string sessionId, CancellationToken ct)
    {
        var session = await sessions.GetAsync(sessionId, ct);
        if (session is null) return NotFoundSession(sessionId);

        var draft = await drafts.GetCurrentDraftSummaryAsync(session, ct);
        return Ok(new SessionStateResponse(
            session.SessionId,
            session.WorkflowState.ToString(),
            session.CreatedAtUtc,
            session.LastActivityUtc,
            new SessionCustomerResponse(session.VerifiedCustomerId is not null, session.CustomerName, session.CustomerEmail, session.CustomerPhone),
            session.DeliveryAddress,
            session.SelectedItems.Select(i => new SelectedItemResponse(i.ProductId, i.Sku, i.Name, i.Quantity, i.UnitPrice)).ToList(),
            draft,
            session.PendingConfirmation is { } p ? new PendingConfirmationResponse(p.OrderId, p.Version, p.GrandTotal, p.PresentedAtUtc) : null,
            session.ConfirmedOrderNumbers,
            session.History.Select(h => new ConversationTurnResponse(h.Role, h.Content, h.TimestampUtc)).ToList()));
    }

    /// <summary>Sends a customer message to the AI agent and returns its reply plus structured data (products, draft, booking).</summary>
    /// <remarks>Omit <c>sessionId</c> to create a new session. <c>aiProvider.isMock</c> tells whether a live LLM produced the reply.</remarks>
    [HttpPost("chat")]
    [EnableRateLimiting("chat")]
    [ProducesResponseType<ChatResponse>(StatusCodes.Status200OK)]
    [ProducesResponseType<ValidationProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status429TooManyRequests)]
    public async Task<IActionResult> Chat([FromBody] ChatRequest request, CancellationToken ct)
    {
        var sessionId = request.SessionId;
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            sessionId = (await sessions.CreateAsync(ct)).SessionId;
        }
        else if (!SessionService.IsValidSessionId(sessionId) || await sessions.GetAsync(sessionId, ct) is null)
        {
            return NotFoundSession(sessionId);
        }

        var result = await agent.ChatAsync(sessionId, request.Message, ct);
        return Ok(ChatResponse.From(result));
    }

    /// <summary>
    /// Explicit customer confirmation ("Confirm Order" button). The backend books the order only if the draft id and
    /// version match the summary shown, prices are unchanged and stock is available. Idempotent per key.
    /// </summary>
    [HttpPost("session/{sessionId}/confirm")]
    [ProducesResponseType<ConfirmOrderResponse>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status422UnprocessableEntity)]
    public async Task<IActionResult> Confirm(string sessionId, [FromBody] ConfirmOrderRequest request,
        [FromHeader(Name = "Idempotency-Key")] string? idempotencyHeader, CancellationToken ct)
    {
        if (!SessionService.IsValidSessionId(sessionId)) return NotFoundSession(sessionId);

        using var _ = await sessionLocks.AcquireAsync(sessionId, ct);
        if (await sessions.GetAsync(sessionId, ct) is null) return NotFoundSession(sessionId);

        var key = string.IsNullOrWhiteSpace(request.IdempotencyKey) ? idempotencyHeader : request.IdempotencyKey;
        if (key is { Length: > 100 }) return BadRequest("Idempotency key must be at most 100 characters.");

        var result = await booking.ConfirmAsync(new ConfirmOrderCommand(sessionId, ConfirmationChannel.CustomerAction, request.DraftOrderId, request.DraftVersion, key), ct);

        var session = await sessions.GetAsync(sessionId, ct);
        if (session is not null)
        {
            sessions.AppendTurn(session, "system", result.Succeeded
                ? $"Customer pressed Confirm Order. Order {result.Data!.OrderNumber} is {result.Data.Status}."
                : $"Customer pressed Confirm Order but booking was rejected: {result.Error!.Code}.");
            await sessions.SaveAsync(session, ct);
        }

        if (!result.Succeeded)
        {
            logger.LogInformation("Confirm rejected for session {SessionId}: {Code}", sessionId, result.Error!.Code);
            return ApiErrors.Problem(this, result.Error);
        }

        var message = result.Data!.WasAlreadyConfirmed
            ? $"Order {result.Data.OrderNumber} was already booked; no duplicate order was created."
            : $"Order {result.Data.OrderNumber} booked successfully.";
        return Ok(new ConfirmOrderResponse(message, result.Data));
    }

    private ObjectResult NotFoundSession(string sessionId) =>
        ApiErrors.Problem(this, new Application.Common.ServiceError(Application.Common.ErrorCodes.SessionNotFound, $"Session '{sessionId}' was not found or has expired."));
}
