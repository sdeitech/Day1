using BookingAgent.Application.Abstractions;
using BookingAgent.Application.Common;
using BookingAgent.Application.Contracts;
using BookingAgent.Domain.Entities;
using BookingAgent.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace BookingAgent.Application.Services;

public class ReservationService
{
    private readonly IAppDbContext _db;
    private readonly IClock _clock;
    private readonly BusinessOptions _opt;

    public ReservationService(IAppDbContext db, IClock clock, IOptions<BusinessOptions> opt) { _db = db; _clock = clock; _opt = opt.Value; }

    public async Task<(List<ValidationIssue> Issues, Restaurant? Restaurant, RestaurantTable? Table)> ValidateAsync(
        Guid userId, Guid restaurantId, DateTime startUtc, int partySize, CancellationToken ct)
    {
        var issues = new List<ValidationIssue>();
        var r = await _db.Restaurants.Include(x => x.Tables).FirstOrDefaultAsync(x => x.Id == restaurantId && x.IsActive, ct);
        if (r == null) { issues.Add(new("NOT_FOUND", "restaurantId", "Restaurant not found.")); return (issues, null, null); }
        if (partySize < 1 || partySize > 20) issues.Add(new("INVALID_PARTY", "partySize", "Party size must be between 1 and 20."));

        var start = DateTime.SpecifyKind(startUtc, DateTimeKind.Utc);
        var now = _clock.UtcNow;
        if (start < now.AddMinutes(_opt.MinLeadMinutes)) issues.Add(new("PAST_DATE", "reservationDate", "That time is in the past or too soon."));
        else if (start > now.AddDays(60)) issues.Add(new("TOO_FAR", "reservationDate", "Reservations can be made at most 60 days ahead."));

        var tz = TimeZones.Find(r.TimeZoneId);
        var t = TimeOnly.FromDateTime(TimeZones.ToLocal(start, tz));
        if (t < r.OpensAt || t.AddMinutes(r.ReservationMinutes) > r.ClosesAt)
            issues.Add(new("OUTSIDE_HOURS", "reservationTime", $"{r.Name} takes reservations between {r.OpensAt:HH:mm} and {r.ClosesAt.AddMinutes(-r.ReservationMinutes):HH:mm}."));
        else if (t.Minute % AvailabilityService.GridMinutes != 0)
            issues.Add(new("NOT_A_SLOT", "reservationTime", "Reservations start on the hour or half hour."));
        if (issues.Count > 0) return (issues, r, null);

        var end = start.AddMinutes(r.ReservationMinutes);
        if (await _db.TableReservations.AnyAsync(x => x.UserId == userId && x.RestaurantId == restaurantId &&
                x.Status == ReservationStatus.Confirmed && x.StartUtc < end && x.EndUtc > start, ct))
            issues.Add(new("DUPLICATE_RESERVATION", "reservationTime", "You already have a reservation at this restaurant that overlaps with this time."));

        var fitting = r.Tables.Where(x => x.IsActive && x.Capacity >= partySize).OrderBy(x => x.Capacity).ThenBy(x => x.Label).ToList();
        if (fitting.Count == 0) { issues.Add(new("CAPACITY", "partySize", $"No table seats {partySize} guests.")); return (issues, r, null); }

        var cells = Enumerable.Range(0, AvailabilityService.CellsFor(r.ReservationMinutes)).Select(i => start.AddMinutes(i * AvailabilityService.GridMinutes)).ToList();
        var ids = fitting.Select(x => x.Id).ToList();
        var busy = await _db.TableSlotLocks.Where(l => ids.Contains(l.TableId) && cells.Contains(l.SlotStartUtc)).Select(l => l.TableId).Distinct().ToListAsync(ct);
        var table = fitting.FirstOrDefault(x => !busy.Contains(x.Id));
        if (table == null) issues.Add(new("NO_TABLE", "reservationTime", "No table is free at that time."));
        return (issues, r, table);
    }

    public async Task<Result<ReservationDto>> BookCoreAsync(UserContext ctx, BookTablePayload p, CancellationToken ct)
    {
        var (issues, r, table) = await ValidateAsync(ctx.UserId, p.RestaurantId, p.StartUtc, p.PartySize, ct);
        if (issues.Count > 0) return Result<ReservationDto>.Invalid(issues);

        var start = DateTime.SpecifyKind(p.StartUtc, DateTimeKind.Utc);
        var res = new TableReservation
        {
            Reference = Refs.New("RSV"), UserId = ctx.UserId, RestaurantId = r!.Id, TableId = table!.Id, StartUtc = start,
            EndUtc = start.AddMinutes(r.ReservationMinutes), PartySize = p.PartySize,
            SpecialRequests = p.SpecialRequests is { Length: > 300 } ? p.SpecialRequests[..300] : p.SpecialRequests
        };
        _db.TableReservations.Add(res);
        for (var i = 0; i < AvailabilityService.CellsFor(r.ReservationMinutes); i++)
            _db.TableSlotLocks.Add(new TableSlotLock { TableId = table.Id, ReservationId = res.Id, SlotStartUtc = start.AddMinutes(i * AvailabilityService.GridMinutes) });
        _db.AuditLogs.Add(new AuditLog { UserId = ctx.UserId, Action = "TABLE_RESERVED", EntityType = "TableReservation", EntityId = res.Id.ToString(), Source = "Backend", Detail = res.Reference });
        await _db.SaveChangesAsync(ct); // unique (TableId, SlotStartUtc) rejects concurrent overlaps
        res.Restaurant = r; res.Table = table;
        return Result<ReservationDto>.Ok(ToDto(res));
    }

    public async Task<Result<ReservationDto>> CancelCoreAsync(UserContext ctx, Guid id, CancellationToken ct)
    {
        var res = await _db.TableReservations.Include(x => x.Restaurant).Include(x => x.Table).FirstOrDefaultAsync(x => x.Id == id, ct);
        if (res == null || !ctx.CanAccess(res.UserId)) return Result<ReservationDto>.Fail(ErrorCodes.NotFound, "Reservation not found.");
        if (res.Status != ReservationStatus.Cancelled)
        {
            res.Status = ReservationStatus.Cancelled;
            _db.TableSlotLocks.RemoveRange(_db.TableSlotLocks.Where(l => l.ReservationId == id));
            await _db.SaveChangesAsync(ct);
        }
        return Result<ReservationDto>.Ok(ToDto(res));
    }

    public Task<Result<ReservationDto>> BookAsync(UserContext ctx, ReservationRequest req, CancellationToken ct) =>
        TxRunner.RunAsync(_db, () => BookCoreAsync(ctx, new BookTablePayload(req.RestaurantId, req.StartUtc, req.PartySize, req.SpecialRequests), ct), null, ct);

    public Task<Result<ReservationDto>> CancelAsync(UserContext ctx, Guid id, CancellationToken ct) =>
        TxRunner.RunAsync(_db, () => CancelCoreAsync(ctx, id, ct), null, ct);

    public async Task<IReadOnlyList<ReservationDto>> ListAsync(UserContext ctx, CancellationToken ct) =>
        (await _db.TableReservations.AsNoTracking().Include(x => x.Restaurant).Include(x => x.Table)
            .Where(x => x.UserId == ctx.UserId).OrderByDescending(x => x.StartUtc).Take(50).ToListAsync(ct)).Select(ToDto).ToList();

    public static ReservationDto ToDto(TableReservation r)
    {
        var tz = TimeZones.Find(r.Restaurant?.TimeZoneId);
        return new ReservationDto(r.Id, r.Reference, r.Restaurant?.Name ?? "", r.Table?.Label ?? "", DateTime.SpecifyKind(r.StartUtc, DateTimeKind.Utc),
            DateTime.SpecifyKind(r.EndUtc, DateTimeKind.Utc), TimeZones.Display(r.StartUtc, tz), r.PartySize, r.Status.ToString().ToUpperInvariant());
    }
}
