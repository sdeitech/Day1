using OrderBookingAgent.Application.Abstractions;
using OrderBookingAgent.Application.DTOs;
using OrderBookingAgent.Domain.Enums;

namespace OrderBookingAgent.Application.Services;

/// <summary>Read-side queries used by the REST API (back-office style views; see the security notes for the POC).</summary>
public sealed class OrderQueryService(IOrderRepository orders)
{
    public async Task<IReadOnlyList<OrderSummaryDto>> ListAsync(string? sessionId, OrderStatus? status, bool includeDrafts, CancellationToken ct = default)
    {
        var result = await orders.ListAsync(new OrderListQuery(sessionId, status, includeDrafts), ct);
        return result.Select(o => o.ToSummary()).ToList();
    }

    /// <summary>Accepts either the internal GUID or the public order number (ORD-yyyyMMdd-XXXXXX).</summary>
    public async Task<OrderSummaryDto?> GetAsync(string idOrNumber, CancellationToken ct = default)
    {
        var order = Guid.TryParse(idOrNumber, out var id)
            ? await orders.GetByIdAsync(id, ct)
            : await orders.GetByOrderNumberAsync(idOrNumber.Trim().ToUpperInvariant(), ct);
        return order?.ToSummary();
    }
}
