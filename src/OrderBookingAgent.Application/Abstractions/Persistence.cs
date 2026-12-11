using OrderBookingAgent.Domain.Entities;
using OrderBookingAgent.Domain.Enums;

namespace OrderBookingAgent.Application.Abstractions;

public interface IProductRepository
{
    Task<Product?> GetByIdAsync(int id, CancellationToken ct = default);

    Task<IReadOnlyList<Product>> ListAsync(string? category = null, CancellationToken ct = default);

    /// <summary>Loads products for a booking. When <paramref name="refresh"/> is true, tracked entities are reloaded from the store.</summary>
    Task<IReadOnlyList<Product>> GetByIdsAsync(IEnumerable<int> ids, bool refresh, CancellationToken ct = default);
}

public interface ICustomerRepository
{
    Task<Customer?> GetByIdAsync(Guid id, CancellationToken ct = default);
    Task<Customer?> GetByEmailAsync(string email, CancellationToken ct = default);
    Task<int> CountAsync(CancellationToken ct = default);
    Task AddAsync(Customer customer, CancellationToken ct = default);
}

public sealed record OrderListQuery(string? SessionId = null, OrderStatus? Status = null, bool IncludeDrafts = false, int Take = 100);

public interface IOrderRepository
{
    Task<Order?> GetByIdAsync(Guid id, CancellationToken ct = default);
    Task<Order?> GetByOrderNumberAsync(string orderNumber, CancellationToken ct = default);
    Task<Order?> GetByIdempotencyKeyAsync(string idempotencyKey, CancellationToken ct = default);
    Task<bool> OrderNumberExistsAsync(string orderNumber, CancellationToken ct = default);
    Task<IReadOnlyList<Order>> ListAsync(OrderListQuery query, CancellationToken ct = default);
    Task<IReadOnlyList<Order>> FindBookedSinceAsync(string customerEmail, DateTime sinceUtc, CancellationToken ct = default);
    Task AddAsync(Order order, CancellationToken ct = default);
}

public interface IUnitOfWork
{
    /// <summary>Persists all pending changes atomically (single SaveChanges / database transaction).</summary>
    Task SaveChangesAsync(CancellationToken ct = default);

    /// <summary>Discards un-saved tracked changes after a failed business operation.</summary>
    void DiscardChanges();
}

/// <summary>Raised by the persistence layer when an optimistic concurrency check fails.</summary>
public sealed class ConcurrencyConflictException(string message, Exception? inner = null) : Exception(message, inner);

public interface IClock
{
    DateTime UtcNow { get; }
}

public interface IOrderNumberGenerator
{
    string Generate(DateTime utcNow);
}
