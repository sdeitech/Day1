using BookingAgent.Application.Abstractions;
using BookingAgent.Application.Common;
using BookingAgent.Application.Contracts;
using BookingAgent.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace BookingAgent.Application.Services;

/// <summary>Database-backed availability. The agent must never invent slots; everything comes from here.</summary>
public class AvailabilityService
{
    public const int GridMinutes = 30;
    private readonly IAppDbContext _db;
    private readonly IClock _clock;
    private readonly BusinessOptions _opt;

    public AvailabilityService(IAppDbContext db, IClock clock, IOptions<BusinessOptions> opt)
    {
        _db = db; _clock = clock; _opt = opt.Value;
    }

    public static bool Matches(TimeOnly t, SlotFilter f)
    {
        if (f.After is { } a && t < a) return false;
        if (f.Before is { } b && t >= b) return false;
        return f.TimePreference?.ToUpperInvariant() switch
        {
            "MORNING" => t.Hour < 12,
            "AFTERNOON" => t.Hour >= 12 && t.Hour < 17,
            "EVENING" => t.Hour >= 17,
            _ => true
        };
    }

    public static SlotFilter ParseFilter(string? pref, string? after, string? before)
    {
        TimeOnly? Parse(string? s) => TimeOnly.TryParseExact(s, "HH:mm", out var t) ? t : null;
        return new SlotFilter(pref, Parse(after), Parse(before));
    }

    // ---------- Clinic ----------
    public async Task<IReadOnlyList<ClinicServiceDto>> GetClinicServicesAsync(CancellationToken ct)
    {
        var rows = await _db.Doctors.AsNoTracking().Where(d => d.IsActive && d.Clinic!.IsActive)
            .Select(d => new { d.Specialty, Clinic = d.Clinic!.Name }).ToListAsync(ct);
        return rows.GroupBy(r => r.Specialty)
            .Select(g => new ClinicServiceDto(g.Key, g.Count(), g.Select(x => x.Clinic).Distinct().ToList()))
            .OrderBy(s => s.Specialty).ToList();
    }

    public async Task<IReadOnlyList<DoctorDto>> SearchDoctorsAsync(string? specialty, string? name, Guid? clinicId, CancellationToken ct)
    {
        var code = SpecialtyCatalog.Normalize(specialty);
        var q = _db.Doctors.AsNoTracking().Where(d => d.IsActive && d.Clinic!.IsActive);
        if (code != null) q = q.Where(d => d.Specialty == code);
        if (clinicId != null) q = q.Where(d => d.ClinicId == clinicId);
        if (!string.IsNullOrWhiteSpace(name))
        {
            var n = name.Trim();
            q = q.Where(d => d.Name.Contains(n));
        }
        return await q.OrderBy(d => d.Name).Take(25)
            .Select(d => new DoctorDto(d.Id, d.Name, d.Specialty, d.ClinicId, d.Clinic!.Name, d.Clinic.Address, d.SlotMinutes))
            .ToListAsync(ct);
    }

    public async Task<Result<SlotSearchResult>> GetSlotsAsync(string? specialty, Guid? doctorId, DateOnly date, SlotFilter filter,
        int max, CancellationToken ct)
    {
        var code = SpecialtyCatalog.Normalize(specialty);
        var q = _db.Doctors.AsNoTracking().Include(d => d.Clinic).Include(d => d.Schedules)
            .Where(d => d.IsActive && d.Clinic!.IsActive);
        if (doctorId != null) q = q.Where(d => d.Id == doctorId);
        else if (code != null) q = q.Where(d => d.Specialty == code);
        else return Result<SlotSearchResult>.Invalid(new[] { new ValidationIssue("MISSING", "specialty", "A specialty or doctor is required.") });

        var doctors = await q.ToListAsync(ct);
        if (doctors.Count == 0)
            return Result<SlotSearchResult>.Fail(ErrorCodes.NotFound, "No matching doctors were found.");

        var tzId = doctors[0].Clinic!.TimeZoneId;
        var slots = new List<SlotDto>();
        foreach (var d in doctors) slots.AddRange(await DoctorSlotsAsync(d, date, filter, ct));
        slots = slots.OrderBy(s => s.StartUtc).ThenBy(s => s.DoctorName).Take(max).ToList();

        DateOnly? next = null;
        if (slots.Count == 0)
        {
            for (var i = 1; i <= 14 && next == null; i++)
            {
                var probe = date.AddDays(i);
                foreach (var d in doctors)
                    if ((await DoctorSlotsAsync(d, probe, new SlotFilter(), ct)).Count > 0) { next = probe; break; }
            }
        }
        return Result<SlotSearchResult>.Ok(new SlotSearchResult(slots, date, next, tzId));
    }

    private async Task<List<SlotDto>> DoctorSlotsAsync(Domain.Entities.Doctor d, DateOnly date, SlotFilter filter, CancellationToken ct)
    {
        var tz = TimeZones.Find(d.Clinic!.TimeZoneId);
        var result = new List<SlotDto>();
        var now = _clock.UtcNow;
        if (date.ToDateTime(TimeOnly.MinValue) > now.AddDays(_opt.MaxAdvanceDays + 1)) return result;

        var dayStart = TimeZones.ToUtc(date, TimeOnly.MinValue, tz) ?? date.ToDateTime(TimeOnly.MinValue);
        var dayEnd = dayStart.AddDays(1);
        var booked = await _db.Appointments.AsNoTracking()
            .Where(a => a.DoctorId == d.Id && a.Status == AppointmentStatus.Scheduled && a.StartUtc >= dayStart && a.StartUtc < dayEnd)
            .Select(a => a.StartUtc).ToListAsync(ct);
        var bookedSet = booked.Select(b => DateTime.SpecifyKind(b, DateTimeKind.Utc)).ToHashSet();
        var earliest = now.AddMinutes(_opt.MinLeadMinutes);

        foreach (var sch in d.Schedules.Where(s => s.DayOfWeek == date.DayOfWeek))
        {
            var from = sch.StartTime > d.Clinic.OpensAt ? sch.StartTime : d.Clinic.OpensAt;
            var to = sch.EndTime < d.Clinic.ClosesAt ? sch.EndTime : d.Clinic.ClosesAt;
            for (var t = from; t.AddMinutes(d.SlotMinutes) <= to; t = t.AddMinutes(d.SlotMinutes))
            {
                if (!Matches(t, filter)) continue;
                var utc = TimeZones.ToUtc(date, t, tz);
                if (utc == null) continue;
                var start = DateTime.SpecifyKind(utc.Value, DateTimeKind.Utc);
                if (start < earliest || bookedSet.Contains(start)) continue;
                var end = start.AddMinutes(d.SlotMinutes);
                result.Add(new SlotDto(d.Id, d.Name, d.Specialty, d.ClinicId, d.Clinic.Name, start, end, TimeZones.Display(start, tz)));
            }
        }
        return result;
    }

    // ---------- Restaurant ----------
    public async Task<Result<TableSearchResult>> GetTablesAsync(Guid restaurantId, DateOnly date, int partySize, SlotFilter filter, int max, CancellationToken ct)
    {
        if (partySize < 1) return Result<TableSearchResult>.Invalid(new[] { new ValidationIssue("INVALID", "partySize", "Party size must be at least 1.") });
        var r = await _db.Restaurants.AsNoTracking().Include(x => x.Tables).FirstOrDefaultAsync(x => x.Id == restaurantId && x.IsActive, ct);
        if (r == null) return Result<TableSearchResult>.Fail(ErrorCodes.NotFound, "Restaurant not found.");

        var tz = TimeZones.Find(r.TimeZoneId);
        var tables = r.Tables.Where(t => t.IsActive && t.Capacity >= partySize).OrderBy(t => t.Capacity).ThenBy(t => t.Label).ToList();
        if (tables.Count == 0)
            return Result<TableSearchResult>.Ok(new TableSearchResult(Array.Empty<TableSlotDto>(), date, r.TimeZoneId,
                $"No table seats {partySize} guests. Please contact the restaurant for large groups."));

        var dayStart = TimeZones.ToUtc(date, TimeOnly.MinValue, tz) ?? date.ToDateTime(TimeOnly.MinValue);
        var tableIds = tables.Select(t => t.Id).ToList();
        var locks = await _db.TableSlotLocks.AsNoTracking()
            .Where(l => tableIds.Contains(l.TableId) && l.SlotStartUtc >= dayStart.AddHours(-6) && l.SlotStartUtc < dayStart.AddHours(30))
            .Select(l => new { l.TableId, l.SlotStartUtc }).ToListAsync(ct);
        var taken = locks.Select(l => (l.TableId, DateTime.SpecifyKind(l.SlotStartUtc, DateTimeKind.Utc))).ToHashSet();

        var cells = CellsFor(r.ReservationMinutes);
        var earliest = _clock.UtcNow.AddMinutes(_opt.MinLeadMinutes);
        var slots = new List<TableSlotDto>();
        for (var t = r.OpensAt; t.AddMinutes(r.ReservationMinutes) <= r.ClosesAt && t >= r.OpensAt; t = t.AddMinutes(GridMinutes))
        {
            if (!Matches(t, filter)) continue;
            var utc = TimeZones.ToUtc(date, t, tz);
            if (utc == null) continue;
            var start = DateTime.SpecifyKind(utc.Value, DateTimeKind.Utc);
            if (start < earliest) continue;
            foreach (var table in tables)
            {
                var free = Enumerable.Range(0, cells).All(i => !taken.Contains((table.Id, start.AddMinutes(i * GridMinutes))));
                if (!free) continue;
                slots.Add(new TableSlotDto(r.Id, r.Name, table.Id, table.Label, table.Capacity, start,
                    start.AddMinutes(r.ReservationMinutes), TimeZones.Display(start, tz)));
                break; // smallest fitting table for this start
            }
            if (slots.Count >= max) break;
        }
        return Result<TableSearchResult>.Ok(new TableSearchResult(slots, date, r.TimeZoneId, slots.Count == 0 ? "No tables are free for that day and time." : null));
    }

    public static int CellsFor(int minutes) => (int)Math.Ceiling(minutes / (double)GridMinutes);
}
