using BookingAgent.Core.Domain;

namespace BookingAgent.Core.Repositories;

/// <summary>Commits all pending repository changes in one transaction.</summary>
public interface IUnitOfWork
{
    /// <exception cref="Common.DuplicateRecordException">A unique constraint was violated.</exception>
    Task<int> SaveChangesAsync(CancellationToken ct = default);
}

public interface IDoctorRepository
{
    Task<IReadOnlyList<Doctor>> SearchAsync(string? specialty, string? name, CancellationToken ct);
    Task<Doctor?> GetAsync(int id, CancellationToken ct);
}

public interface IAppointmentRepository
{
    Task<IReadOnlyList<DateTime>> GetBookedStartTimesAsync(int doctorId, DateTime fromInclusive, DateTime toExclusive, CancellationToken ct);
    Task<bool> IsBookedAsync(int doctorId, DateTime start, CancellationToken ct);
    Task<int> CountUpcomingAsync(string userId, DateTime fromInclusive, CancellationToken ct);
    Task<bool> UserHasAppointmentAtAsync(string userId, DateTime start, CancellationToken ct);
    Task<IReadOnlyList<Appointment>> ListByUserAsync(string userId, CancellationToken ct);
    /// <summary>Confirmed appointments of one doctor starting at or after <paramref name="fromInclusive"/>, soonest first.</summary>
    Task<IReadOnlyList<Appointment>> ListUpcomingForDoctorAsync(int doctorId, DateTime fromInclusive, CancellationToken ct);
    void Add(Appointment appointment);
}

public interface IBouquetRepository
{
    Task<IReadOnlyList<Bouquet>> SearchAsync(string? query, decimal? maxPrice, CancellationToken ct);
    Task<Bouquet?> GetAsync(int id, CancellationToken ct);
}

public interface IFlowerOrderRepository
{
    Task<FlowerOrder?> GetByKeyAsync(string orderKey, CancellationToken ct);
    Task<IReadOnlyList<FlowerOrder>> ListByUserAsync(string userId, CancellationToken ct);
    void Add(FlowerOrder order);
}

public interface IConversationRepository
{
    void Add(Conversation conversation);
    /// <summary>Returns the conversation only if it belongs to <paramref name="userId"/>.</summary>
    Task<Conversation?> GetOwnedAsync(Guid id, string userId, CancellationToken ct);
    Task<IReadOnlyList<ConversationMessage>> GetMessagesAsync(Guid conversationId, CancellationToken ct);
    void AddMessage(ConversationMessage message);
    Task TouchAsync(Guid conversationId, DateTime utcNow, CancellationToken ct);
}

public interface IPendingActionRepository
{
    void Add(PendingAction action);
    Task<PendingAction?> GetAsync(Guid id, CancellationToken ct);
    Task<PendingAction?> GetOpenForConversationAsync(Guid conversationId, CancellationToken ct);
    /// <summary>How many confirmable actions the user has had created since <paramref name="sinceUtc"/> (rate guardrail).</summary>
    Task<int> CountCreatedSinceAsync(string userId, DateTime sinceUtc, CancellationToken ct);
    /// <summary>
    /// Atomically moves the action from <paramref name="from"/> to <paramref name="to"/>.
    /// Returns false if it was not in the expected state (e.g. another request got there first).
    /// </summary>
    Task<bool> TryTransitionAsync(Guid id, PendingActionStatus from, PendingActionStatus to, DateTime utcNow, CancellationToken ct);
}

public interface IDoctorScheduleRepository
{
    Task<DoctorAccount?> GetAccountByUserAsync(string userId, CancellationToken ct);
    Task<DoctorAccount?> GetAccountByDoctorAsync(int doctorId, CancellationToken ct);

    /// <summary>The doctor's schedule with its blocks (read-only), or null when the clinic default applies.</summary>
    Task<DoctorSchedule?> GetScheduleAsync(int doctorId, CancellationToken ct);
    /// <summary>Same, but tracked so it can be changed and saved.</summary>
    Task<DoctorSchedule?> GetScheduleForUpdateAsync(int doctorId, CancellationToken ct);
    void AddSchedule(DoctorSchedule schedule);
    /// <summary>Replaces all blocks of a tracked schedule with <paramref name="blocks"/>.</summary>
    void ReplaceBlocks(DoctorSchedule schedule, IEnumerable<WorkingBlock> blocks);

    /// <summary>Time off that ends on or after <paramref name="fromDate"/>, earliest first.</summary>
    Task<IReadOnlyList<DoctorTimeOff>> ListTimeOffAsync(int doctorId, DateOnly fromDate, CancellationToken ct);
    /// <summary>Returns the entry only if it belongs to <paramref name="doctorId"/>.</summary>
    Task<DoctorTimeOff?> GetTimeOffAsync(int id, int doctorId, CancellationToken ct);
    void AddTimeOff(DoctorTimeOff timeOff);
    void RemoveTimeOff(DoctorTimeOff timeOff);
}
