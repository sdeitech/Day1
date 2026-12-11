using Microsoft.EntityFrameworkCore;
using OrderBookingAgent.Application.Abstractions;
using OrderBookingAgent.Domain.Entities;
using OrderBookingAgent.Domain.Enums;

namespace OrderBookingAgent.Infrastructure.Persistence;

internal sealed class ProductRepository(OrderBookingDbContext db) : IProductRepository
{
    public Task<Product?> GetByIdAsync(int id, CancellationToken ct = default) =>
        db.Products.FirstOrDefaultAsync(p => p.Id == id, ct);

    public async Task<IReadOnlyList<Product>> ListAsync(string? category = null, CancellationToken ct = default)
    {
        var query = db.Products.AsNoTracking();
        if (!string.IsNullOrWhiteSpace(category))
        {
            var normalized = category.Trim().ToLower();
            query = query.Where(p => p.Category.ToLower() == normalized);
        }

        return await query.OrderBy(p => p.Id).ToListAsync(ct);
    }

    public async Task<IReadOnlyList<Product>> GetByIdsAsync(IEnumerable<int> ids, bool refresh, CancellationToken ct = default)
    {
        var idList = ids.Distinct().ToList();
        var products = await db.Products.Where(p => idList.Contains(p.Id)).ToListAsync(ct);
        if (refresh)
        {
            foreach (var product in products) await db.Entry(product).ReloadAsync(ct);
        }

        return products;
    }
}

internal sealed class CustomerRepository(OrderBookingDbContext db) : ICustomerRepository
{
    public Task<Customer?> GetByIdAsync(Guid id, CancellationToken ct = default) => db.Customers.FirstOrDefaultAsync(c => c.Id == id, ct);

    public Task<Customer?> GetByEmailAsync(string email, CancellationToken ct = default)
    {
        var normalized = email.Trim().ToLowerInvariant();
        return db.Customers.FirstOrDefaultAsync(c => c.Email == normalized, ct);
    }

    public Task<int> CountAsync(CancellationToken ct = default) => db.Customers.CountAsync(ct);

    public async Task AddAsync(Customer customer, CancellationToken ct = default) => await db.Customers.AddAsync(customer, ct);
}

internal sealed class OrderRepository(OrderBookingDbContext db) : IOrderRepository
{
    public Task<Order?> GetByIdAsync(Guid id, CancellationToken ct = default) =>
        db.Orders.Include(o => o.Lines).FirstOrDefaultAsync(o => o.Id == id, ct);

    public Task<Order?> GetByOrderNumberAsync(string orderNumber, CancellationToken ct = default) =>
        db.Orders.Include(o => o.Lines).FirstOrDefaultAsync(o => o.OrderNumber == orderNumber, ct);

    public Task<Order?> GetByIdempotencyKeyAsync(string idempotencyKey, CancellationToken ct = default) =>
        db.Orders.Include(o => o.Lines).FirstOrDefaultAsync(o => o.IdempotencyKey == idempotencyKey, ct);

    public Task<bool> OrderNumberExistsAsync(string orderNumber, CancellationToken ct = default) =>
        db.Orders.AnyAsync(o => o.OrderNumber == orderNumber, ct);

    public async Task<IReadOnlyList<Order>> ListAsync(OrderListQuery query, CancellationToken ct = default)
    {
        var q = db.Orders.AsNoTracking().Include(o => o.Lines).AsQueryable();
        if (!string.IsNullOrWhiteSpace(query.SessionId)) q = q.Where(o => o.SessionId == query.SessionId);
        if (query.Status is not null) q = q.Where(o => o.Status == query.Status);
        else if (!query.IncludeDrafts) q = q.Where(o => o.Status != OrderStatus.Draft && o.Status != OrderStatus.AwaitingConfirmation);
        return await q.OrderByDescending(o => o.CreatedAtUtc).Take(Math.Clamp(query.Take, 1, 500)).ToListAsync(ct);
    }

    public async Task<IReadOnlyList<Order>> FindBookedSinceAsync(string customerEmail, DateTime sinceUtc, CancellationToken ct = default)
    {
        var email = customerEmail.Trim().ToLowerInvariant();
        return await db.Orders.AsNoTracking().Include(o => o.Lines)
            .Where(o => o.CustomerEmail == email && o.ConfirmedAtUtc != null && o.ConfirmedAtUtc >= sinceUtc && o.Status != OrderStatus.Cancelled)
            .ToListAsync(ct);
    }

    public async Task AddAsync(Order order, CancellationToken ct = default) => await db.Orders.AddAsync(order, ct);
}

internal sealed class UnitOfWork(OrderBookingDbContext db) : IUnitOfWork
{
    public async Task SaveChangesAsync(CancellationToken ct = default)
    {
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException ex)
        {
            throw new ConcurrencyConflictException("The data was modified by another request.", ex);
        }
    }

    public void DiscardChanges() => db.ChangeTracker.Clear();
}
