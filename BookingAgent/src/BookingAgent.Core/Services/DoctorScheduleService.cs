using System.Globalization;
using BookingAgent.Core.Common;
using BookingAgent.Core.Domain;
using BookingAgent.Core.Repositories;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace BookingAgent.Core.Services;

public sealed record DoctorProfile(int DoctorId, string Name, string Specialty, string Clinic);

/// <param name="Start">Clinic-local, HH:mm.</param>
public sealed record WorkingHoursDto(DayOfWeek Day, string Start, string End);

public sealed record TimeOffView(int Id, DateOnly StartDate, DateOnly EndDate, string Note);

/// <param name="IsCustom">False while the doctor still uses the clinic default grid (then <paramref name="Hours"/> is empty).</param>
/// <param name="Version">Send this back as ExpectedVersion when saving; it detects edits made elsewhere.</param>
public sealed record ScheduleView(
    int DoctorId,
    bool IsCustom,
    int Version,
    int SlotMinutes,
    IReadOnlyList<WorkingHoursDto> Hours,
    IReadOnlyList<TimeOffView> TimeOff,
    IReadOnlyList<string> DefaultSlotTimes,
    IReadOnlyList<DayOfWeek> DefaultWorkingDays);

public sealed record UpdateScheduleCommand(int ExpectedVersion, int SlotMinutes, IReadOnlyList<WorkingHoursDto>? Hours);

/// <summary>What a doctor sees of their own bookings. Deliberately no patient identity: the reference is enough.</summary>
public sealed record DoctorAppointmentView(string Reference, DateTime Start, string Reason);

public interface IDoctorScheduleService
{
    /// <exception cref="ForbiddenException">The account is not linked to a doctor.</exception>
    Task<DoctorProfile> GetProfileAsync(string userId, CancellationToken ct);
    Task<ScheduleView> GetScheduleAsync(string userId, CancellationToken ct);
    Task<ScheduleView> UpdateScheduleAsync(string userId, UpdateScheduleCommand command, CancellationToken ct);
    Task<TimeOffView> AddTimeOffAsync(string userId, DateOnly startDate, DateOnly endDate, string? note, CancellationToken ct);
    Task RemoveTimeOffAsync(string userId, int timeOffId, CancellationToken ct);
    Task<IReadOnlyList<DoctorAppointmentView>> ListUpcomingAppointmentsAsync(string userId, CancellationToken ct);
    /// <summary>Development sign-in helper: the account linked to a demo doctor.</summary>
    Task<(string UserId, string DoctorName)> GetDevAccountAsync(int doctorId, CancellationToken ct);
}

public sealed class DoctorScheduleService(
    IDoctorScheduleRepository schedules,
    IDoctorRepository doctors,
    IAppointmentRepository appointments,
    IUnitOfWork unitOfWork,
    IDoctorLock locks,
    IOptions<ClinicOptions> options,
    TimeProvider time,
    ILogger<DoctorScheduleService> logger) : IDoctorScheduleService
{
    public static readonly IReadOnlySet<int> AllowedSlotMinutes = new HashSet<int> { 10, 15, 20, 30, 45, 60, 90, 120 };
    public const int MaxBlocksPerDay = 4;
    public const int MaxNoteLength = 200;
    private const int MaxTimeOffHorizonDays = 365;
    private const int MaxAffectedShown = 20;

    private readonly ClinicOptions _opt = options.Value;

    // ------------------------------------------------------------------ reads

    public async Task<DoctorProfile> GetProfileAsync(string userId, CancellationToken ct)
    {
        var doctor = await RequireDoctorAsync(userId, ct);
        return new DoctorProfile(doctor.Id, doctor.Name, doctor.Specialty, doctor.Clinic);
    }

    public async Task<ScheduleView> GetScheduleAsync(string userId, CancellationToken ct)
    {
        var doctor = await RequireDoctorAsync(userId, ct);
        return await BuildViewAsync(doctor.Id, ct);
    }

    public async Task<IReadOnlyList<DoctorAppointmentView>> ListUpcomingAppointmentsAsync(string userId, CancellationToken ct)
    {
        var doctor = await RequireDoctorAsync(userId, ct);
        var upcoming = await appointments.ListUpcomingForDoctorAsync(doctor.Id, LocalNow(), ct);
        return upcoming.Select(a => new DoctorAppointmentView(a.BookingReference, a.StartTime, a.Reason)).ToList();
    }

    public async Task<(string UserId, string DoctorName)> GetDevAccountAsync(int doctorId, CancellationToken ct)
    {
        var doctor = await doctors.GetAsync(doctorId, ct) ?? throw new NotFoundException("That doctor does not exist.");
        var account = await schedules.GetAccountByDoctorAsync(doctorId, ct)
                      ?? throw new NotFoundException("That doctor has no account.");
        return (account.UserId, doctor.Name);
    }

    // ------------------------------------------------------------------ schedule

    public async Task<ScheduleView> UpdateScheduleAsync(string userId, UpdateScheduleCommand command, CancellationToken ct)
    {
        var doctor = await RequireDoctorAsync(userId, ct);
        var blocks = ValidateAndBuildBlocks(command, doctor.Id);

        await using var gate = await locks.AcquireAsync(doctor.Id, ct);

        var schedule = await schedules.GetScheduleForUpdateAsync(doctor.Id, ct);
        var currentVersion = schedule?.Version ?? 0;
        if (command.ExpectedVersion != currentVersion)
            throw new ConflictException("SCHEDULE_CHANGED", "Your schedule was changed somewhere else. Reload it and try again.");

        // The change must not leave an existing booking outside the doctor's availability.
        var timeOff = await schedules.ListTimeOffAsync(doctor.Id, DateOnly.FromDateTime(LocalNow()), ct);
        var candidate = new DoctorSchedule { DoctorId = doctor.Id, SlotMinutes = command.SlotMinutes, Blocks = blocks };
        await EnsureNoBookingStrandedAsync(doctor.Id, candidate, timeOff, "change your hours", ct);

        var now = time.GetUtcNow().UtcDateTime;
        if (schedule is null)
        {
            schedules.AddSchedule(new DoctorSchedule
            {
                DoctorId = doctor.Id,
                SlotMinutes = command.SlotMinutes,
                Version = 1,
                UpdatedUtc = now,
                Blocks = blocks,
            });
        }
        else
        {
            schedule.SlotMinutes = command.SlotMinutes;
            schedule.Version = currentVersion + 1;
            schedule.UpdatedUtc = now;
            schedules.ReplaceBlocks(schedule, blocks);
        }

        await SaveOrConflictAsync(ct);
        logger.LogInformation("Doctor {DoctorId} saved schedule version {Version} ({Blocks} blocks, {Slot} min slots)",
            doctor.Id, currentVersion + 1, blocks.Count, command.SlotMinutes);
        return await BuildViewAsync(doctor.Id, ct);
    }

    // ------------------------------------------------------------------ time off

    public async Task<TimeOffView> AddTimeOffAsync(string userId, DateOnly startDate, DateOnly endDate, string? note, CancellationToken ct)
    {
        var doctor = await RequireDoctorAsync(userId, ct);
        var today = DateOnly.FromDateTime(LocalNow());

        if (startDate < today)
            throw new RequestValidationException("Days off must start today or later.");
        if (endDate < startDate)
            throw new RequestValidationException("The last day off cannot be before the first.");
        if (endDate.DayNumber - startDate.DayNumber + 1 > _opt.MaxTimeOffDays)
            throw new RequestValidationException($"A single time-off period can be at most {_opt.MaxTimeOffDays} days.");
        if (endDate > today.AddDays(MaxTimeOffHorizonDays))
            throw new RequestValidationException("Days off can be set at most a year ahead.");
        var cleanNote = CleanNote(note);

        await using var gate = await locks.AcquireAsync(doctor.Id, ct);

        var existing = await schedules.ListTimeOffAsync(doctor.Id, today, ct);
        if (existing.Count >= _opt.MaxTimeOffEntries)
            throw new BusinessRuleException($"You can have at most {_opt.MaxTimeOffEntries} upcoming days-off periods. Remove one first.");
        if (existing.Any(t => startDate <= t.EndDate && endDate >= t.StartDate))
            throw new ConflictException("TIME_OFF_OVERLAP", "That overlaps days off you already set.");

        var entry = new DoctorTimeOff { DoctorId = doctor.Id, StartDate = startDate, EndDate = endDate, Note = cleanNote };
        var schedule = await schedules.GetScheduleAsync(doctor.Id, ct);
        await EnsureNoBookingStrandedAsync(doctor.Id, schedule, existing.Append(entry).ToList(), "take those days off", ct);

        schedules.AddTimeOff(entry);
        await SaveOrConflictAsync(ct);
        logger.LogInformation("Doctor {DoctorId} added time off {Start}..{End}", doctor.Id, startDate, endDate);
        return ToView(entry);
    }

    public async Task RemoveTimeOffAsync(string userId, int timeOffId, CancellationToken ct)
    {
        var doctor = await RequireDoctorAsync(userId, ct);

        await using var gate = await locks.AcquireAsync(doctor.Id, ct);
        // Looked up by (id, doctor): another doctor's entry looks exactly like a missing one.
        var entry = await schedules.GetTimeOffAsync(timeOffId, doctor.Id, ct)
                    ?? throw new NotFoundException("That days-off entry does not exist.");
        schedules.RemoveTimeOff(entry);
        await SaveOrConflictAsync(ct);
        logger.LogInformation("Doctor {DoctorId} removed time off {TimeOffId}", doctor.Id, timeOffId);
    }

    // ------------------------------------------------------------------ internals

    private DateTime LocalNow() => time.GetLocalNow().DateTime;

    private async Task<Doctor> RequireDoctorAsync(string userId, CancellationToken ct)
    {
        var account = await schedules.GetAccountByUserAsync(userId, ct)
                      ?? throw new ForbiddenException("Only doctors can manage a schedule.");
        return await doctors.GetAsync(account.DoctorId, ct)
               ?? throw new ForbiddenException("Only doctors can manage a schedule.");
    }

    private async Task<ScheduleView> BuildViewAsync(int doctorId, CancellationToken ct)
    {
        var schedule = await schedules.GetScheduleAsync(doctorId, ct);
        var timeOff = await schedules.ListTimeOffAsync(doctorId, DateOnly.FromDateTime(LocalNow()), ct);

        var hours = schedule is null
            ? []
            : schedule.Blocks
                .OrderBy(b => b.Day == DayOfWeek.Sunday ? 7 : (int)b.Day) // Monday first
                .ThenBy(b => b.Start)
                .Select(b => new WorkingHoursDto(b.Day, Format(b.Start), Format(b.End)))
                .ToList();

        return new ScheduleView(
            doctorId,
            schedule is not null,
            schedule?.Version ?? 0,
            schedule?.SlotMinutes ?? 30,
            hours,
            timeOff.Select(ToView).ToList(),
            // The configuration binder appends appsettings values to an array's built-in defaults, so de-duplicate.
            _opt.SlotTimes.Distinct().Order().ToList(),
            _opt.WorkingDays.Distinct().Order().ToList());
    }

    private async Task EnsureNoBookingStrandedAsync(
        int doctorId, DoctorSchedule? schedule, IReadOnlyList<DoctorTimeOff> timeOff, string what, CancellationToken ct)
    {
        var upcoming = await appointments.ListUpcomingForDoctorAsync(doctorId, LocalNow(), ct);
        var affected = upcoming
            .Where(a => !SlotCalculator.SlotsFor(DateOnly.FromDateTime(a.StartTime), _opt, schedule, timeOff)
                .Contains(TimeOnly.FromDateTime(a.StartTime)))
            .Select(a => new AffectedAppointment(a.BookingReference, a.StartTime))
            .ToList();

        if (affected.Count == 0)
            return;

        logger.LogInformation("Doctor {DoctorId} could not {What}: {Count} booking(s) would be left outside availability", doctorId, what, affected.Count);
        throw new ScheduleConflictException(
            affected.Count == 1
                ? $"You can't {what}: 1 booked appointment would be left outside your availability. Move or cancel it first."
                : $"You can't {what}: {affected.Count} booked appointments would be left outside your availability. Move or cancel them first.",
            affected.Take(MaxAffectedShown).ToList());
    }

    private List<WorkingBlock> ValidateAndBuildBlocks(UpdateScheduleCommand command, int doctorId)
    {
        if (command.ExpectedVersion < 0)
            throw new RequestValidationException("Invalid schedule version.");
        if (!AllowedSlotMinutes.Contains(command.SlotMinutes))
            throw new RequestValidationException($"Appointment length must be one of {string.Join(", ", AllowedSlotMinutes.Order())} minutes.");
        if (command.Hours is null)
            throw new RequestValidationException("Working hours are required (send an empty list for no availability).");
        if (command.Hours.Count > 7 * MaxBlocksPerDay)
            throw new RequestValidationException("Too many time ranges.");

        var blocks = new List<WorkingBlock>();
        foreach (var h in command.Hours)
        {
            if (!Enum.IsDefined(h.Day))
                throw new RequestValidationException("Unknown weekday.");
            var start = ParseClockTime(h.Start, "start");
            var end = ParseClockTime(h.End, "end");
            if (end <= start)
                throw new RequestValidationException($"On {h.Day}, the end time must be after the start time.");
            if ((end.ToTimeSpan() - start.ToTimeSpan()).TotalMinutes < command.SlotMinutes)
                throw new RequestValidationException($"On {h.Day}, {h.Start}-{h.End} is shorter than one {command.SlotMinutes}-minute appointment.");
            blocks.Add(new WorkingBlock { DoctorId = doctorId, Day = h.Day, Start = start, End = end });
        }

        foreach (var day in blocks.GroupBy(b => b.Day))
        {
            var ordered = day.OrderBy(b => b.Start).ToList();
            if (ordered.Count > MaxBlocksPerDay)
                throw new RequestValidationException($"At most {MaxBlocksPerDay} time ranges per day ({day.Key}).");
            for (var i = 1; i < ordered.Count; i++)
                if (ordered[i].Start < ordered[i - 1].End)
                    throw new RequestValidationException($"On {day.Key}, time ranges overlap.");
        }
        return blocks;
    }

    private static TimeOnly ParseClockTime(string? value, string label)
    {
        if (string.IsNullOrWhiteSpace(value)
            || !TimeOnly.TryParseExact(value, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var t))
            throw new RequestValidationException($"The {label} time must look like 09:00.");
        if (t.Minute % 5 != 0)
            throw new RequestValidationException("Times must be on 5-minute boundaries.");
        return t;
    }

    private static string CleanNote(string? note)
    {
        var cleaned = new string((note ?? "").Where(c => !char.IsControl(c)).ToArray()).Trim();
        return cleaned.Length > MaxNoteLength
            ? throw new RequestValidationException($"The note can be at most {MaxNoteLength} characters.")
            : cleaned;
    }

    private async Task SaveOrConflictAsync(CancellationToken ct)
    {
        try
        {
            await unitOfWork.SaveChangesAsync(ct);
        }
        catch (Exception ex) when (ex is DuplicateRecordException or ConcurrencyConflictException)
        {
            throw new ConflictException("SCHEDULE_CHANGED", "Your schedule was changed somewhere else. Reload it and try again.");
        }
    }

    private static string Format(TimeOnly t) => t.ToString("HH:mm", CultureInfo.InvariantCulture);

    private static TimeOffView ToView(DoctorTimeOff t) => new(t.Id, t.StartDate, t.EndDate, t.Note);
}
