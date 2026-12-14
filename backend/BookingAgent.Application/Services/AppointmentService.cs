using System.Text.RegularExpressions;
using BookingAgent.Application.Abstractions;
using BookingAgent.Application.Common;
using BookingAgent.Application.Contracts;
using BookingAgent.Domain.Entities;
using BookingAgent.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace BookingAgent.Application.Services;

public partial class AppointmentService
{
    [GeneratedRegex(@"^\+?[0-9 ()\-]{7,20}$")] private static partial Regex PhoneRx();
    [GeneratedRegex(@"^[\p{L}][\p{L} .'\-]{1,99}$")] private static partial Regex NameRx();

    private readonly IAppDbContext _db;
    private readonly IClock _clock;
    private readonly BusinessOptions _opt;
    private readonly IdempotencyService _idem;
    private readonly IAuditService _audit;
    private readonly INotificationService _notify;

    public AppointmentService(IAppDbContext db, IClock clock, IOptions<BusinessOptions> opt, IdempotencyService idem,
        IAuditService audit, INotificationService notify)
    { _db = db; _clock = clock; _opt = opt.Value; _idem = idem; _audit = audit; _notify = notify; }

    // ---------- Deterministic validation (independent of the LLM) ----------
    public async Task<(List<ValidationIssue> Issues, Doctor? Doctor)> ValidateAsync(Guid userId, Guid doctorId, DateTime startUtc,
        string? patientName, string? phone, Guid? excludeAppointmentId, CancellationToken ct)
    {
        var issues = new List<ValidationIssue>();
        if (string.IsNullOrWhiteSpace(patientName) || !NameRx().IsMatch(patientName.Trim()))
            issues.Add(new("INVALID_NAME", "patientName", "Please provide the patient's full name."));
        if (!string.IsNullOrWhiteSpace(phone) && !PhoneRx().IsMatch(phone.Trim()))
            issues.Add(new("INVALID_PHONE", "contactPhone", "The contact phone number doesn't look valid."));

        var doctor = await _db.Doctors.Include(d => d.Clinic).Include(d => d.Schedules)
            .FirstOrDefaultAsync(d => d.Id == doctorId && d.IsActive && d.Clinic!.IsActive, ct);
        if (doctor == null) { issues.Add(new("DOCTOR_NOT_FOUND", "doctorId", "That doctor is not available.")); return (issues, null); }

        var start = DateTime.SpecifyKind(startUtc, DateTimeKind.Utc);
        var now = _clock.UtcNow;
        if (start < now.AddMinutes(_opt.MinLeadMinutes))
            issues.Add(new("PAST_DATE", "appointmentDate", "That time is in the past or too soon. Please choose a later time."));
        else if (start > now.AddDays(_opt.MaxAdvanceDays))
            issues.Add(new("TOO_FAR", "appointmentDate", $"Appointments can be booked at most {_opt.MaxAdvanceDays} days ahead."));

        var tz = TimeZones.Find(doctor.Clinic!.TimeZoneId);
        var local = TimeZones.ToLocal(start, tz);
        var t = TimeOnly.FromDateTime(local);
        var end = start.AddMinutes(doctor.SlotMinutes);
        var inHours = t >= doctor.Clinic.OpensAt && t.AddMinutes(doctor.SlotMinutes) <= doctor.Clinic.ClosesAt;
        if (!inHours)
            issues.Add(new("OUTSIDE_HOURS", "appointmentTime", $"The clinic is open {doctor.Clinic.OpensAt:HH:mm}–{doctor.Clinic.ClosesAt:HH:mm}."));
        else
        {
            var onSchedule = doctor.Schedules.Any(s => s.DayOfWeek == local.DayOfWeek && t >= s.StartTime &&
                t.AddMinutes(doctor.SlotMinutes) <= s.EndTime && ((t.ToTimeSpan() - s.StartTime.ToTimeSpan()).TotalMinutes % doctor.SlotMinutes) == 0);
            if (!onSchedule)
                issues.Add(new("NOT_A_SLOT", "appointmentTime", $"{doctor.Name} has no appointment slot at that time."));
        }
        if (issues.Count > 0) return (issues, doctor);

        var taken = await _db.Appointments.AnyAsync(a => a.DoctorId == doctorId && a.StartUtc == start &&
            a.Status == AppointmentStatus.Scheduled && a.Id != excludeAppointmentId, ct);
        if (taken) issues.Add(new("DOCTOR_UNAVAILABLE", "appointmentTime", $"{doctor.Name} is already booked at that time."));

        var overlap = await _db.Appointments.AnyAsync(a => a.UserId == userId && a.Status == AppointmentStatus.Scheduled &&
            a.Id != excludeAppointmentId && a.StartUtc < end && a.EndUtc > start, ct);
        if (overlap) issues.Add(new("DUPLICATE_APPOINTMENT", "appointmentTime", "You already have an appointment that overlaps with this time."));
        return (issues, doctor);
    }

    // ---------- Core operations (run inside a caller-owned transaction) ----------
    public async Task<Result<AppointmentDto>> BookCoreAsync(UserContext ctx, BookAppointmentPayload p, CancellationToken ct)
    {
        var (issues, doctor) = await ValidateAsync(ctx.UserId, p.DoctorId, p.StartUtc, p.PatientName, p.ContactPhone, null, ct);
        if (issues.Count > 0) return Result<AppointmentDto>.Invalid(issues);

        var start = DateTime.SpecifyKind(p.StartUtc, DateTimeKind.Utc);
        var appt = new Appointment
        {
            Reference = Refs.New("APT"), UserId = ctx.UserId, DoctorId = doctor!.Id, ClinicId = doctor.ClinicId,
            StartUtc = start, EndUtc = start.AddMinutes(doctor.SlotMinutes),
            AppointmentType = string.IsNullOrWhiteSpace(p.AppointmentType) ? "CONSULTATION" : p.AppointmentType.Trim().ToUpperInvariant(),
            PatientName = p.PatientName.Trim(), ContactPhone = p.ContactPhone?.Trim()
        };
        _db.Appointments.Add(appt);
        _db.AuditLogs.Add(new AuditLog { UserId = ctx.UserId, Action = "APPOINTMENT_BOOKED", EntityType = "Appointment", EntityId = appt.Id.ToString(), Source = "Backend", Detail = appt.Reference });
        await _db.SaveChangesAsync(ct); // unique index (DoctorId, StartUtc) guards against concurrent double booking
        appt.Doctor = doctor; appt.Clinic = doctor.Clinic;
        return Result<AppointmentDto>.Ok(ToDto(appt));
    }

    public async Task<Result<AppointmentDto>> RescheduleCoreAsync(UserContext ctx, ReschedulePayload p, CancellationToken ct)
    {
        var appt = await _db.Appointments.Include(a => a.Doctor).Include(a => a.Clinic).FirstOrDefaultAsync(a => a.Id == p.AppointmentId, ct);
        if (appt == null || !ctx.CanAccess(appt.UserId)) return Result<AppointmentDto>.Fail(ErrorCodes.NotFound, "Appointment not found.");
        if (appt.Status != AppointmentStatus.Scheduled) return Result<AppointmentDto>.Fail(ErrorCodes.Conflict, "Only scheduled appointments can be rescheduled.");
        if (appt.StartUtc < _clock.UtcNow.AddMinutes(_opt.CancelCutoffMinutes))
            return Result<AppointmentDto>.Fail(ErrorCodes.Conflict, $"Appointments can't be changed within {_opt.CancelCutoffMinutes / 60} hours of the start time. Please contact the clinic.");

        var (issues, doctor) = await ValidateAsync(appt.UserId, appt.DoctorId, p.NewStartUtc, appt.PatientName, appt.ContactPhone, appt.Id, ct);
        if (issues.Count > 0) return Result<AppointmentDto>.Invalid(issues);

        appt.StartUtc = DateTime.SpecifyKind(p.NewStartUtc, DateTimeKind.Utc);
        appt.EndUtc = appt.StartUtc.AddMinutes(doctor!.SlotMinutes);
        appt.UpdatedAtUtc = _clock.UtcNow;
        _db.AuditLogs.Add(new AuditLog { UserId = ctx.UserId, Action = "APPOINTMENT_RESCHEDULED", EntityType = "Appointment", EntityId = appt.Id.ToString(), Source = "Backend", Detail = appt.Reference });
        await _db.SaveChangesAsync(ct);
        return Result<AppointmentDto>.Ok(ToDto(appt));
    }

    public async Task<Result<AppointmentDto>> CancelCoreAsync(UserContext ctx, Guid appointmentId, CancellationToken ct)
    {
        var appt = await _db.Appointments.Include(a => a.Doctor).Include(a => a.Clinic).FirstOrDefaultAsync(a => a.Id == appointmentId, ct);
        if (appt == null || !ctx.CanAccess(appt.UserId)) return Result<AppointmentDto>.Fail(ErrorCodes.NotFound, "Appointment not found.");
        if (appt.Status == AppointmentStatus.Cancelled) return Result<AppointmentDto>.Ok(ToDto(appt)); // idempotent
        if (appt.Status != AppointmentStatus.Scheduled) return Result<AppointmentDto>.Fail(ErrorCodes.Conflict, "This appointment can no longer be cancelled.");
        if (!ctx.IsStaff && appt.StartUtc < _clock.UtcNow.AddMinutes(_opt.CancelCutoffMinutes))
            return Result<AppointmentDto>.Fail(ErrorCodes.Conflict, $"Appointments can't be cancelled within {_opt.CancelCutoffMinutes / 60} hours of the start time. Please contact the clinic.");
        appt.Status = AppointmentStatus.Cancelled;
        appt.UpdatedAtUtc = _clock.UtcNow;
        _db.AuditLogs.Add(new AuditLog { UserId = ctx.UserId, Action = "APPOINTMENT_CANCELLED", EntityType = "Appointment", EntityId = appt.Id.ToString(), Source = "Backend", Detail = appt.Reference });
        await _db.SaveChangesAsync(ct);
        return Result<AppointmentDto>.Ok(ToDto(appt));
    }

    // ---------- Public API used by REST controllers ----------
    public async Task<Result<AppointmentDto>> BookAsync(UserContext ctx, AppointmentRequest req, string? idempotencyKey, CancellationToken ct)
    {
        var hash = Refs.Hash($"{req.DoctorId}|{req.StartUtc:O}|{req.PatientName}");
        var hit = await _idem.CheckAsync(ctx.UserId, "appointment", idempotencyKey, hash, ct);
        if (hit.Mismatch) return Result<AppointmentDto>.Fail(ErrorCodes.Conflict, "This Idempotency-Key was already used with a different request.");
        if (hit.Exists && Guid.TryParse(hit.ResultId, out var existing)) return await GetAsync(ctx, existing, ct);

        var result = await TxRunner.RunAsync(_db, async () =>
        {
            var r = await BookCoreAsync(ctx, new BookAppointmentPayload(req.DoctorId, req.StartUtc, req.AppointmentType, req.PatientName, req.ContactPhone), ct);
            if (r.IsSuccess) { _idem.Record(ctx.UserId, "appointment", idempotencyKey, hash, r.Value!.Id.ToString(), r.Value.Reference); await _db.SaveChangesAsync(ct); }
            return r;
        }, null, ct);
        if (result.IsSuccess)
            await _notify.NotifyAsync(ctx.UserId, "Appointment confirmed", $"{result.Value!.Reference}: {result.Value.LocalDisplay} with {result.Value.DoctorName}", ct);
        return result;
    }

    public Task<Result<AppointmentDto>> RescheduleAsync(UserContext ctx, Guid id, RescheduleRequest req, CancellationToken ct) =>
        TxRunner.RunAsync(_db, () => RescheduleCoreAsync(ctx, new ReschedulePayload(id, req.NewStartUtc), ct), null, ct);

    public Task<Result<AppointmentDto>> CancelAsync(UserContext ctx, Guid id, CancellationToken ct) =>
        TxRunner.RunAsync(_db, () => CancelCoreAsync(ctx, id, ct), null, ct);

    public async Task<IReadOnlyList<AppointmentDto>> ListAsync(UserContext ctx, bool upcomingOnly, bool all, CancellationToken ct)
    {
        var q = _db.Appointments.AsNoTracking().Include(a => a.Doctor).Include(a => a.Clinic).AsQueryable();
        if (!(all && ctx.IsStaff)) q = q.Where(a => a.UserId == ctx.UserId);
        if (upcomingOnly) q = q.Where(a => a.StartUtc >= _clock.UtcNow && a.Status == AppointmentStatus.Scheduled);
        return (await q.OrderBy(a => a.StartUtc).Take(100).ToListAsync(ct)).Select(ToDto).ToList();
    }

    public async Task<Result<AppointmentDto>> GetAsync(UserContext ctx, Guid id, CancellationToken ct)
    {
        var a = await _db.Appointments.AsNoTracking().Include(x => x.Doctor).Include(x => x.Clinic).FirstOrDefaultAsync(x => x.Id == id, ct);
        // Return NOT_FOUND (not FORBIDDEN) for other users' data so identifiers can't be probed.
        return a == null || !ctx.CanAccess(a.UserId) ? Result<AppointmentDto>.Fail(ErrorCodes.NotFound, "Appointment not found.") : Result<AppointmentDto>.Ok(ToDto(a));
    }

    public static AppointmentDto ToDto(Appointment a)
    {
        var tz = TimeZones.Find(a.Clinic?.TimeZoneId);
        return new AppointmentDto(a.Id, a.Reference, a.DoctorId, a.Doctor?.Name ?? "", a.Doctor?.Specialty ?? "", a.Clinic?.Name ?? "",
            a.Clinic?.Address ?? "", DateTime.SpecifyKind(a.StartUtc, DateTimeKind.Utc), DateTime.SpecifyKind(a.EndUtc, DateTimeKind.Utc),
            TimeZones.Display(a.StartUtc, tz), a.AppointmentType, a.Status.ToString().ToUpperInvariant(), a.PatientName);
    }
}
