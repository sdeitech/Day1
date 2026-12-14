using BookingAgent.Application.Abstractions;
using BookingAgent.Application.Common;
using BookingAgent.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace BookingAgent.Application.Services;

/// <summary>Runs work in one database transaction, translating constraint violations into conflicts.</summary>
public static class TxRunner
{
    public static async Task<Result<T>> RunAsync<T>(IAppDbContext db, Func<Task<Result<T>>> work, Func<Task>? compensate, CancellationToken ct)
    {
        var strategy = db.Database.CreateExecutionStrategy();
        return await strategy.ExecuteAsync(async () =>
        {
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            try
            {
                var r = await work();
                if (!r.IsSuccess) { await tx.RollbackAsync(ct); return r; }
                await tx.CommitAsync(ct);
                return r;
            }
            catch (DbUpdateException)
            {
                await tx.RollbackAsync(CancellationToken.None);
                if (compensate != null) await compensate();
                return Result<T>.Fail(ErrorCodes.Conflict, "That slot or item was just taken by someone else. Please choose another option.");
            }
            catch
            {
                await tx.RollbackAsync(CancellationToken.None);
                if (compensate != null) await compensate();
                throw;
            }
        });
    }
}

public class AuditService : IAuditService
{
    private readonly IAppDbContext _db;
    public AuditService(IAppDbContext db) => _db = db;

    public async Task WriteAsync(Guid? userId, string action, string entityType, string? entityId, string source, string? detail = null, CancellationToken ct = default)
    {
        _db.AuditLogs.Add(new AuditLog { UserId = userId, Action = action, EntityType = entityType, EntityId = entityId, Source = source, Detail = detail });
        await _db.SaveChangesAsync(ct);
    }
}

public class IdempotencyService
{
    private readonly IAppDbContext _db;
    public IdempotencyService(IAppDbContext db) => _db = db;

    public sealed record Hit(bool Exists, bool Mismatch, string? ResultId, string? ResultReference);

    public async Task<Hit> CheckAsync(Guid userId, string scope, string? key, string requestHash, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(key)) return new Hit(false, false, null, null);
        var rec = await _db.IdempotencyRecords.AsNoTracking().FirstOrDefaultAsync(r => r.UserId == userId && r.Scope == scope && r.Key == key, ct);
        if (rec == null) return new Hit(false, false, null, null);
        return new Hit(true, rec.RequestHash != requestHash, rec.ResultId, rec.ResultReference);
    }

    public void Record(Guid userId, string scope, string? key, string requestHash, string resultId, string reference)
    {
        if (string.IsNullOrWhiteSpace(key)) return;
        _db.IdempotencyRecords.Add(new IdempotencyRecord
        { UserId = userId, Scope = scope, Key = key, RequestHash = requestHash, ResultId = resultId, ResultReference = reference });
    }
}
