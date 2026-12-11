using Microsoft.AspNetCore.Mvc;
using OrderBookingAgent.API.Infrastructure;
using OrderBookingAgent.Application.Common;
using OrderBookingAgent.Application.DTOs;
using OrderBookingAgent.Application.Services;
using OrderBookingAgent.Domain.Enums;

namespace OrderBookingAgent.API.Controllers;

/// <summary>
/// Order records (back-office view). POC NOTE: unauthenticated — protect with authentication/authorization
/// before any non-local deployment (see ARCHITECTURE.md, Security).
/// </summary>
[ApiController]
[Route("api/orders")]
[Produces("application/json")]
public sealed class OrdersController(OrderQueryService orders) : ControllerBase
{
    /// <summary>Lists orders. By default only booked/cancelled orders; set includeDrafts=true to include drafts.</summary>
    [HttpGet]
    [ProducesResponseType<IReadOnlyList<OrderSummaryDto>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> List([FromQuery] string? sessionId, [FromQuery] OrderStatus? status, [FromQuery] bool includeDrafts = false, CancellationToken ct = default) =>
        Ok(await orders.ListAsync(sessionId, status, includeDrafts, ct));

    /// <summary>Gets an order by internal id (GUID) or by order number (ORD-yyyyMMdd-XXXXXX).</summary>
    [HttpGet("{id}")]
    [ProducesResponseType<OrderSummaryDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Get(string id, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(id) || id.Length > 64) return ApiErrors.Problem(this, new ServiceError(ErrorCodes.ValidationFailed, "Invalid order id."));
        var order = await orders.GetAsync(id, ct);
        return order is null ? ApiErrors.Problem(this, new ServiceError(ErrorCodes.OrderNotFound, $"Order '{id}' not found.")) : Ok(order);
    }
}
