using System.Security.Cryptography;
using System.Text;
using BookingAgent.Core.Common;
using BookingAgent.Core.Domain;
using BookingAgent.Core.Repositories;
using Microsoft.Extensions.Options;

namespace BookingAgent.Core.Services;

public interface IAppointmentService
{
    Task<IReadOnlyList<Doctor>> SearchDoctorsAsync(string? specialty, string? name, CancellationToken ct);
    Task<(Doctor Doctor, IReadOnlyList<DateTime> Slots)> GetAvailableSlotsAsync(int doctorId, DateOnly date, CancellationToken ct);
    /// <summary>Validates that the slot is on the doctor's schedule, is in the future and is free.</summary>
    Task<Doctor> EnsureSlotBookableAsync(string userId, int doctorId, DateTime start, CancellationToken ct);
    Task<Appointment> BookAsync(string userId, int doctorId, DateTime start, string reason, CancellationToken ct);
    Task<IReadOnlyList<Appointment>> ListAsync(string userId, CancellationToken ct);
}

public sealed class AppointmentService(
    IDoctorRepository doctors,
    IAppointmentRepository appointments,
    IDoctorScheduleRepository schedules,
    IUnitOfWork unitOfWork,
    IDoctorLock doctorLock,
    IOptions<ClinicOptions> options,
    TimeProvider time) : IAppointmentService
{
    private readonly ClinicOptions _opt = options.Value;

    public Task<IReadOnlyList<Doctor>> SearchDoctorsAsync(string? specialty, string? name, CancellationToken ct)
        => doctors.SearchAsync(specialty, name, ct);

    public async Task<(Doctor, IReadOnlyList<DateTime>)> GetAvailableSlotsAsync(int doctorId, DateOnly date, CancellationToken ct)
    {
        var doctor = await doctors.GetAsync(doctorId, ct) ?? throw new BusinessRuleException("Unknown doctor.");
        var now = time.GetLocalNow().DateTime;

        if (!IsWithinHorizon(date, now))
            return (doctor, []);

        var dayStart = date.ToDateTime(TimeOnly.MinValue);
        var booked = (await appointments.GetBookedStartTimesAsync(doctorId, dayStart, dayStart.AddDays(1), ct)).ToHashSet();

        var free = (await SlotsForAsync(doctorId, date, ct))
            .Select(t => date.ToDateTime(t))
            .Where(t => t > now && !booked.Contains(t))
            .ToList();
        return (doctor, free);
    }

    public async Task<Doctor> EnsureSlotBookableAsync(string userId, int doctorId, DateTime start, CancellationToken ct)
    {
        var doctor = await doctors.GetAsync(doctorId, ct) ?? throw new BusinessRuleException("Unknown doctor.");
        var now = time.GetLocalNow().DateTime;

        if (start <= now)
            throw new BusinessRuleException("That time is in the past.");
        var date = DateOnly.FromDateTime(start);
        if (!IsWithinHorizon(date, now)
            || start.TimeOfDay.Seconds != 0 || start.Millisecond != 0
            || !(await SlotsForAsync(doctorId, date, ct)).Contains(TimeOnly.FromDateTime(start)))
            throw new BusinessRuleException("That is not an available appointment time for this clinic.");
        if (await appointments.IsBookedAsync(doctorId, start, ct))
            throw new BusinessRuleException("That slot is no longer available.");

        // Guardrails on what one user may hold, independent of anything the model says.
        if (await appointments.UserHasAppointmentAtAsync(userId, start, ct))
            throw new BusinessRuleException("You already have an appointment at that time.");
        if (await appointments.CountUpcomingAsync(userId, now, ct) >= _opt.MaxUpcomingAppointments)
            throw new BusinessRuleException(
                $"You already have {_opt.MaxUpcomingAppointments} upcoming appointments, which is the maximum. Please cancel one first.");

        return doctor;
    }

    public async Task<Appointment> BookAsync(string userId, int doctorId, DateTime start, string reason, CancellationToken ct)
    {
        // Held across check and save so a doctor changing their schedule cannot slip in between them.
        await using var gate = await doctorLock.AcquireAsync(doctorId, ct);

        await EnsureSlotBookableAsync(userId, doctorId, start, ct);

        var appointment = new Appointment
        {
            UserId = userId,
            DoctorId = doctorId,
            StartTime = start,
            Reason = reason,
            BookingReference = "APT-" + Convert.ToHexString(
                SHA256.HashData(Encoding.UTF8.GetBytes($"{userId}|{doctorId}|{start:O}")))[..8],
            CreatedUtc = time.GetUtcNow().UtcDateTime,
        };
        appointments.Add(appointment);

        try
        {
            await unitOfWork.SaveChangesAsync(ct);
        }
        catch (DuplicateRecordException)
        {
            // The unique (doctor, start) index is the real guard against two users taking one slot.
            throw new BusinessRuleException("That slot has just been taken by someone else.");
        }

        return appointment;
    }

    public Task<IReadOnlyList<Appointment>> ListAsync(string userId, CancellationToken ct)
        => appointments.ListByUserAsync(userId, ct);

    private async Task<IReadOnlyList<TimeOnly>> SlotsForAsync(int doctorId, DateOnly date, CancellationToken ct)
    {
        var schedule = await schedules.GetScheduleAsync(doctorId, ct);
        var timeOff = await schedules.ListTimeOffAsync(doctorId, date, ct);
        return SlotCalculator.SlotsFor(date, _opt, schedule, timeOff);
    }

    private bool IsWithinHorizon(DateOnly date, DateTime now)
        => date >= DateOnly.FromDateTime(now)
           && date <= DateOnly.FromDateTime(now).AddDays(_opt.BookingHorizonDays);
}
