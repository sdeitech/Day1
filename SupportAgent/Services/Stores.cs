using Microsoft.EntityFrameworkCore;
using SupportAgent.Data;

namespace SupportAgent.Services;

public sealed class OrderRepository(IDbContextFactory<SupportDbContext> factory)
{
    public async Task<List<OrderEntity>> ListForUserAsync(string userId, CancellationToken ct)
    {
        await using var db = await factory.CreateDbContextAsync(ct);
        return await db.Orders.AsNoTracking().Where(x => x.CustomerId == userId).OrderByDescending(x => x.CreatedAt).ToListAsync(ct);
    }

    public async Task<OrderEntity?> GetForUserAsync(string userId, int orderId, CancellationToken ct)
    {
        await using var db = await factory.CreateDbContextAsync(ct);
        return await db.Orders.AsNoTracking().SingleOrDefaultAsync(x => x.Id == orderId && x.CustomerId == userId, ct);
    }
}

public sealed class ApprovalStore(IDbContextFactory<SupportDbContext> factory)
{
    public async Task<PendingActionEntity> AddAsync(PendingActionEntity action, CancellationToken ct)
    {
        await using var db = await factory.CreateDbContextAsync(ct);
        db.PendingActions.Add(action);
        await db.SaveChangesAsync(ct);
        return action;
    }

    public async Task<List<PendingActionView>> ListForUserAsync(string userId, bool support, CancellationToken ct)
    {
        await using var db = await factory.CreateDbContextAsync(ct);
        var query = db.PendingActions.AsNoTracking().Where(x => support || x.CustomerId == userId);
        return await query.OrderByDescending(x => x.CreatedAt)
            .Select(x => new PendingActionView(x.Id, x.OrderId, x.Amount, x.Currency, x.Reason, x.Status, x.CreatedAt)).ToListAsync(ct);
    }

    public async Task<bool> ReviewAsync(string id, string reviewer, bool approve, CancellationToken ct)
    {
        await using var db = await factory.CreateDbContextAsync(ct);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var action = await db.PendingActions.SingleOrDefaultAsync(x => x.Id == id, ct);
        if (action is null || action.Status != "Pending") return false;
        if (approve)
        {
            var order = await db.Orders.SingleOrDefaultAsync(x => x.Id == action.OrderId && x.CustomerId == action.CustomerId, ct);
            if (order is null || order.Status != "Delivered") return false;
            order.Status = "Refunded";
        }
        action.Status = approve ? "Approved" : "Rejected";
        action.ReviewedAt = DateTimeOffset.UtcNow;
        action.ReviewedBy = reviewer;
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return true;
    }
}

public sealed class ConversationStore(IDbContextFactory<SupportDbContext> factory, IConfiguration config)
{
    private readonly int _maxTurns = Math.Clamp(config.GetValue("Agent:MaxHistoryTurns", 20), 2, 100);

    public async Task<List<ChatTurn>> LoadAsync(string userId, string conversationId, CancellationToken ct)
    {
        await using var db = await factory.CreateDbContextAsync(ct);
        var conversation = await db.Conversations.AsNoTracking().Include(x => x.Turns)
            .SingleOrDefaultAsync(x => x.Id == conversationId && x.UserId == userId, ct);
        return conversation?.Turns.OrderBy(x => x.Id).Select(x => new ChatTurn(x.Role, x.Text)).ToList() ?? [];
    }

    public async Task SaveAsync(string userId, string conversationId, List<ChatTurn> turns, CancellationToken ct)
    {
        await using var db = await factory.CreateDbContextAsync(ct);
        var conversation = await db.Conversations.Include(x => x.Turns)
            .SingleOrDefaultAsync(x => x.Id == conversationId && x.UserId == userId, ct);
        if (conversation is null)
        {
            conversation = new ConversationEntity { Id = conversationId, UserId = userId };
            db.Conversations.Add(conversation);
        }
        conversation.UpdatedAt = DateTimeOffset.UtcNow;
        conversation.Turns.Clear();
        foreach (var turn in turns.TakeLast(_maxTurns))
            conversation.Turns.Add(new ConversationTurnEntity { Role = turn.Role, Text = turn.Text });
        await db.SaveChangesAsync(ct);
    }
}
