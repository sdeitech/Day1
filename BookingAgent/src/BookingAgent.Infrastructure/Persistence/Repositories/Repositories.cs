using BookingAgent.Core.Domain;
using BookingAgent.Core.Repositories;
using Microsoft.EntityFrameworkCore;

namespace BookingAgent.Infrastructure.Persistence.Repositories;

public sealed class DoctorRepository(AppDbContext db) : IDoctorRepository
{
    public async Task<IReadOnlyList<Doctor>> SearchAsync(string? specialty, string? name, CancellationToken ct)
    {
        var q = db.Doctors.AsNoTracking();
        if (!string.IsNullOrWhiteSpace(specialty))
            q = q.Where(d => EF.Functions.Like(d.Specialty, $"%{Escape(specialty)}%", "\\"));
        if (!string.IsNullOrWhiteSpace(name))
            {
            // The name filter matches the doctor, the clinic or its area, so "Hingaghat" finds clinics there.
            var pattern = $"%{Escape(name)}%";
            q = q.Where(d => EF.Functions.Like(d.Name, pattern, "\\") || EF.Functions.Like(d.Clinic, pattern, "\\"));
        }
        return await q.OrderBy(d => d.Name).Take(20).ToListAsync(ct);
    }

    public Task<Doctor?> GetAsync(int id, CancellationToken ct)
        => db.Doctors.AsNoTracking().FirstOrDefaultAsync(d => d.Id == id, ct);

    internal static string Escape(string s) => s.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_");
}

public sealed class AppointmentRepository(AppDbContext db) : IAppointmentRepository
{
    public async Task<IReadOnlyList<DateTime>> GetBookedStartTimesAsync(int doctorId, DateTime from, DateTime to, CancellationToken ct)
        => await db.Appointments.AsNoTracking()
            .Where(a => a.DoctorId == doctorId && a.StartTime >= from && a.StartTime < to && a.Status == AppointmentStatus.Confirmed)
            .Select(a => a.StartTime)
            .ToListAsync(ct);

    public Task<bool> IsBookedAsync(int doctorId, DateTime start, CancellationToken ct)
        => db.Appointments.AnyAsync(a => a.DoctorId == doctorId && a.StartTime == start && a.Status == AppointmentStatus.Confirmed, ct);

    public Task<int> CountUpcomingAsync(string userId, DateTime fromInclusive, CancellationToken ct)
        => db.Appointments.CountAsync(a => a.UserId == userId && a.StartTime >= fromInclusive && a.Status == AppointmentStatus.Confirmed, ct);

    public Task<bool> UserHasAppointmentAtAsync(string userId, DateTime start, CancellationToken ct)
        => db.Appointments.AnyAsync(a => a.UserId == userId && a.StartTime == start && a.Status == AppointmentStatus.Confirmed, ct);

    public async Task<IReadOnlyList<Appointment>> ListUpcomingForDoctorAsync(int doctorId, DateTime fromInclusive, CancellationToken ct)
        => await db.Appointments.AsNoTracking()
            .Where(a => a.DoctorId == doctorId && a.StartTime >= fromInclusive && a.Status == AppointmentStatus.Confirmed)
            .OrderBy(a => a.StartTime)
            .Take(500)
            .ToListAsync(ct);

    public async Task<IReadOnlyList<Appointment>> ListByUserAsync(string userId, CancellationToken ct)
        => await db.Appointments.AsNoTracking().Include(a => a.Doctor)
            .Where(a => a.UserId == userId)
            .OrderBy(a => a.StartTime)
            .Take(50)
            .ToListAsync(ct);

    public void Add(Appointment appointment) => db.Appointments.Add(appointment);
}

public sealed class BouquetRepository(AppDbContext db) : IBouquetRepository
{
    public async Task<IReadOnlyList<Bouquet>> SearchAsync(string? query, decimal? maxPrice, CancellationToken ct)
    {
        var q = db.Bouquets.AsNoTracking();
        if (!string.IsNullOrWhiteSpace(query))
        {
            var pattern = $"%{DoctorRepository.Escape(query)}%";
            q = q.Where(b => EF.Functions.Like(b.Name, pattern, "\\") || EF.Functions.Like(b.Description, pattern, "\\"));
        }
        if (maxPrice is not null)
            q = q.Where(b => b.Price <= maxPrice);
        return await q.OrderBy(b => b.Price).Take(20).ToListAsync(ct);
    }

    public Task<Bouquet?> GetAsync(int id, CancellationToken ct)
        => db.Bouquets.AsNoTracking().FirstOrDefaultAsync(b => b.Id == id, ct);
}

public sealed class FlowerOrderRepository(AppDbContext db) : IFlowerOrderRepository
{
    public Task<FlowerOrder?> GetByKeyAsync(string orderKey, CancellationToken ct)
        => db.FlowerOrders.AsNoTracking().Include(o => o.Bouquet).FirstOrDefaultAsync(o => o.OrderKey == orderKey, ct);

    public async Task<IReadOnlyList<FlowerOrder>> ListByUserAsync(string userId, CancellationToken ct)
        => await db.FlowerOrders.AsNoTracking().Include(o => o.Bouquet)
            .Where(o => o.UserId == userId)
            .OrderByDescending(o => o.CreatedUtc)
            .Take(50)
            .ToListAsync(ct);

    public void Add(FlowerOrder order) => db.FlowerOrders.Add(order);
}

public sealed class ConversationRepository(AppDbContext db) : IConversationRepository
{
    public void Add(Conversation conversation) => db.Conversations.Add(conversation);

    public Task<Conversation?> GetOwnedAsync(Guid id, string userId, CancellationToken ct)
        => db.Conversations.AsNoTracking().FirstOrDefaultAsync(c => c.Id == id && c.UserId == userId, ct);

    public async Task<IReadOnlyList<ConversationMessage>> GetMessagesAsync(Guid conversationId, CancellationToken ct)
        => await db.ConversationMessages.AsNoTracking()
            .Where(m => m.ConversationId == conversationId)
            .OrderBy(m => m.Sequence)
            .ToListAsync(ct);

    public void AddMessage(ConversationMessage message) => db.ConversationMessages.Add(message);

    public Task TouchAsync(Guid conversationId, DateTime utcNow, CancellationToken ct)
        => db.Conversations.Where(c => c.Id == conversationId)
            .ExecuteUpdateAsync(s => s.SetProperty(c => c.UpdatedUtc, utcNow), ct);
}

public sealed class PendingActionRepository(AppDbContext db) : IPendingActionRepository
{
    public void Add(PendingAction action) => db.PendingActions.Add(action);

    public Task<PendingAction?> GetAsync(Guid id, CancellationToken ct)
        => db.PendingActions.AsNoTracking().FirstOrDefaultAsync(a => a.Id == id, ct);

    public Task<PendingAction?> GetOpenForConversationAsync(Guid conversationId, CancellationToken ct)
        => db.PendingActions.AsNoTracking()
            .FirstOrDefaultAsync(a => a.ConversationId == conversationId && a.Status == PendingActionStatus.Pending, ct);

    public Task<int> CountCreatedSinceAsync(string userId, DateTime sinceUtc, CancellationToken ct)
        => db.PendingActions.CountAsync(a => a.UserId == userId && a.CreatedUtc >= sinceUtc, ct);

    public async Task<bool> TryTransitionAsync(Guid id, PendingActionStatus from, PendingActionStatus to, DateTime utcNow, CancellationToken ct)
    {
        // One conditional UPDATE: only the request that sees the expected status wins.
        var rows = await db.PendingActions
            .Where(a => a.Id == id && a.Status == from)
            .ExecuteUpdateAsync(s => s
                .SetProperty(a => a.Status, to)
                .SetProperty(a => a.ResolvedUtc, to == PendingActionStatus.Executing ? (DateTime?)null : utcNow), ct);
        return rows == 1;
    }
}

public sealed class DoctorScheduleRepository(AppDbContext db) : IDoctorScheduleRepository
{
    public Task<DoctorAccount?> GetAccountByUserAsync(string userId, CancellationToken ct)
        => db.DoctorAccounts.AsNoTracking().FirstOrDefaultAsync(a => a.UserId == userId, ct);

    public Task<DoctorAccount?> GetAccountByDoctorAsync(int doctorId, CancellationToken ct)
        => db.DoctorAccounts.AsNoTracking().FirstOrDefaultAsync(a => a.DoctorId == doctorId, ct);

    public Task<DoctorSchedule?> GetScheduleAsync(int doctorId, CancellationToken ct)
        => db.DoctorSchedules.AsNoTracking().Include(s => s.Blocks).FirstOrDefaultAsync(s => s.DoctorId == doctorId, ct);

    public Task<DoctorSchedule?> GetScheduleForUpdateAsync(int doctorId, CancellationToken ct)
        => db.DoctorSchedules.Include(s => s.Blocks).FirstOrDefaultAsync(s => s.DoctorId == doctorId, ct);

    public void AddSchedule(DoctorSchedule schedule) => db.DoctorSchedules.Add(schedule);

    public void ReplaceBlocks(DoctorSchedule schedule, IEnumerable<WorkingBlock> blocks)
    {
        db.WorkingBlocks.RemoveRange(schedule.Blocks.ToList());
        schedule.Blocks.Clear();
        foreach (var block in blocks)
            schedule.Blocks.Add(block);
    }

    public async Task<IReadOnlyList<DoctorTimeOff>> ListTimeOffAsync(int doctorId, DateOnly fromDate, CancellationToken ct)
        => await db.DoctorTimeOff.AsNoTracking()
            .Where(t => t.DoctorId == doctorId && t.EndDate >= fromDate)
            .OrderBy(t => t.StartDate)
            .ToListAsync(ct);

    public Task<DoctorTimeOff?> GetTimeOffAsync(int id, int doctorId, CancellationToken ct)
        => db.DoctorTimeOff.FirstOrDefaultAsync(t => t.Id == id && t.DoctorId == doctorId, ct);

    public void AddTimeOff(DoctorTimeOff timeOff) => db.DoctorTimeOff.Add(timeOff);

    public void RemoveTimeOff(DoctorTimeOff timeOff) => db.DoctorTimeOff.Remove(timeOff);
}
