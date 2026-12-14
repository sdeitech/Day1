using System.Text.Json;
using System.Text.Json.Serialization;
using BookingAgent.Application.Abstractions;
using BookingAgent.Application.Common;
using BookingAgent.Application.Contracts;
using BookingAgent.Domain.Entities;
using BookingAgent.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace BookingAgent.Application.Services;

/// <summary>
/// Confirm-then-execute gate for every state-changing operation proposed by the agent.
/// The LLM can only PREPARE an action. Only the authenticated user can CONFIRM it (UI button or explicit
/// affirmative handled by the API gateway), and only a CONFIRMED action can be EXECUTED, exactly once.
/// </summary>
public class ActionService
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Converters = { new JsonStringEnumConverter() } };

    private readonly IAppDbContext _db;
    private readonly IClock _clock;
    private readonly BusinessOptions _opt;
    private readonly AppointmentService _appointments;
    private readonly ReservationService _reservations;
    private readonly OrderService _orders;
    private readonly INotificationService _notify;
    private readonly IPaymentGateway _payments;

    public ActionService(IAppDbContext db, IClock clock, IOptions<BusinessOptions> opt, AppointmentService appointments,
        ReservationService reservations, OrderService orders, INotificationService notify, IPaymentGateway payments)
    { _db = db; _clock = clock; _opt = opt.Value; _appointments = appointments; _reservations = reservations; _orders = orders; _notify = notify; _payments = payments; }

    // ---------------- PREPARE ----------------
    public async Task<Result<PendingActionDto>> PrepareBookAppointmentAsync(UserContext ctx, string sessionId, BookAppointmentPayload p, CancellationToken ct)
    {
        var (issues, doctor) = await _appointments.ValidateAsync(ctx.UserId, p.DoctorId, p.StartUtc, p.PatientName, p.ContactPhone, null, ct);
        if (issues.Count > 0) return Result<PendingActionDto>.Invalid(issues);
        var tz = TimeZones.Find(doctor!.Clinic!.TimeZoneId);
        var when = TimeZones.Display(p.StartUtc, tz);
        var summary = $"Book a {doctor.Specialty.ToLowerInvariant()} appointment for {p.PatientName.Trim()} with {doctor.Name} at {doctor.Clinic.Name} ({doctor.Clinic.Address}) on {when}.";
        var details = new { type = "appointment", doctor = doctor.Name, specialty = doctor.Specialty, clinic = doctor.Clinic.Name, address = doctor.Clinic.Address,
            when, patient = p.PatientName.Trim(), minutes = doctor.SlotMinutes };
        return await CreateAsync(ctx, sessionId, PendingActionKind.BookAppointment, p, summary, details, ct);
    }

    public async Task<Result<PendingActionDto>> PrepareRescheduleAsync(UserContext ctx, string sessionId, ReschedulePayload p, CancellationToken ct)
    {
        var a = await _db.Appointments.AsNoTracking().Include(x => x.Doctor).Include(x => x.Clinic).FirstOrDefaultAsync(x => x.Id == p.AppointmentId, ct);
        if (a == null || !ctx.CanAccess(a.UserId)) return Result<PendingActionDto>.Fail(ErrorCodes.NotFound, "Appointment not found.");
        if (a.Status != AppointmentStatus.Scheduled) return Result<PendingActionDto>.Fail(ErrorCodes.Conflict, "Only scheduled appointments can be rescheduled.");
        var (issues, _) = await _appointments.ValidateAsync(a.UserId, a.DoctorId, p.NewStartUtc, a.PatientName, a.ContactPhone, a.Id, ct);
        if (issues.Count > 0) return Result<PendingActionDto>.Invalid(issues);
        var tz = TimeZones.Find(a.Clinic!.TimeZoneId);
        var summary = $"Reschedule appointment {a.Reference} with {a.Doctor!.Name} from {TimeZones.Display(a.StartUtc, tz)} to {TimeZones.Display(p.NewStartUtc, tz)}.";
        var details = new { type = "reschedule", reference = a.Reference, doctor = a.Doctor.Name, from = TimeZones.Display(a.StartUtc, tz), to = TimeZones.Display(p.NewStartUtc, tz) };
        return await CreateAsync(ctx, sessionId, PendingActionKind.RescheduleAppointment, p, summary, details, ct);
    }

    public async Task<Result<PendingActionDto>> PrepareCancelAppointmentAsync(UserContext ctx, string sessionId, CancelAppointmentPayload p, CancellationToken ct)
    {
        var a = await _db.Appointments.AsNoTracking().Include(x => x.Doctor).Include(x => x.Clinic).FirstOrDefaultAsync(x => x.Id == p.AppointmentId, ct);
        if (a == null || !ctx.CanAccess(a.UserId)) return Result<PendingActionDto>.Fail(ErrorCodes.NotFound, "Appointment not found.");
        if (a.Status != AppointmentStatus.Scheduled) return Result<PendingActionDto>.Fail(ErrorCodes.Conflict, "This appointment is not active.");
        var tz = TimeZones.Find(a.Clinic!.TimeZoneId);
        var summary = $"Cancel appointment {a.Reference} with {a.Doctor!.Name} on {TimeZones.Display(a.StartUtc, tz)}.";
        return await CreateAsync(ctx, sessionId, PendingActionKind.CancelAppointment, p, summary,
            new { type = "cancel-appointment", reference = a.Reference, doctor = a.Doctor.Name, when = TimeZones.Display(a.StartUtc, tz) }, ct);
    }

    public async Task<Result<PendingActionDto>> PrepareBookTableAsync(UserContext ctx, string sessionId, BookTablePayload p, CancellationToken ct)
    {
        var (issues, r, table) = await _reservations.ValidateAsync(ctx.UserId, p.RestaurantId, p.StartUtc, p.PartySize, ct);
        if (issues.Count > 0) return Result<PendingActionDto>.Invalid(issues);
        var when = TimeZones.Display(p.StartUtc, TimeZones.Find(r!.TimeZoneId));
        var summary = $"Reserve a table for {p.PartySize} at {r.Name} on {when}.";
        return await CreateAsync(ctx, sessionId, PendingActionKind.BookTable, p, summary,
            new { type = "reservation", restaurant = r.Name, address = r.Address, when, partySize = p.PartySize, table = table!.Label }, ct);
    }

    public async Task<Result<PendingActionDto>> PrepareOrderAsync(UserContext ctx, string sessionId, OrderRequest req, CancellationToken ct)
    {
        var priced = await _orders.QuoteAsync(req, ct);
        if (!priced.IsSuccess) return Result<PendingActionDto>.From(priced.Error!);
        var q = priced.Value!.Quote;
        var lines = string.Join("; ", q.Lines.Select(l => $"{l.Quantity}× {l.Name}{(l.OptionsText != null ? $" ({l.OptionsText})" : "")}"));
        var where = req.Fulfillment == FulfillmentType.Delivery ? $"delivery to {req.DeliveryAddress}" : "pickup";
        var summary = $"Place order: {lines}; {where}; pay by {req.PaymentMethod}. Total {q.Total:0.00} {q.Currency}.";
        return await CreateAsync(ctx, sessionId, PendingActionKind.PlaceOrder, req, summary,
            new { type = "order", restaurant = priced.Value.Restaurant?.Name, fulfillment = req.Fulfillment.ToString(), address = req.DeliveryAddress,
                payment = req.PaymentMethod.ToString(), quote = q, instructions = req.SpecialInstructions }, ct);
    }

    public async Task<Result<PendingActionDto>> PrepareCancelOrderAsync(UserContext ctx, string sessionId, CancelOrderPayload p, CancellationToken ct)
    {
        var o = await _db.Orders.AsNoTracking().FirstOrDefaultAsync(x => x.Id == p.OrderId, ct);
        if (o == null || !ctx.CanAccess(o.UserId)) return Result<PendingActionDto>.Fail(ErrorCodes.NotFound, "Order not found.");
        if (o.Status is not (OrderStatus.Pending or OrderStatus.Confirmed))
            return Result<PendingActionDto>.Fail(ErrorCodes.Conflict, o.Status == OrderStatus.Cancelled ? "This order is already cancelled." : "This order is already being prepared or delivered and can't be cancelled here.");
        var summary = $"Cancel order {o.Reference} (total {o.Total:0.00} {o.Currency}).{(o.PaymentStatus == PaymentStatus.Authorized ? " Your payment will be refunded." : "")}";
        return await CreateAsync(ctx, sessionId, PendingActionKind.CancelOrder, p, summary, new { type = "cancel-order", reference = o.Reference, total = o.Total, currency = o.Currency }, ct);
    }

    private async Task<Result<PendingActionDto>> CreateAsync<T>(UserContext ctx, string sessionId, PendingActionKind kind, T payload, string summary, object details, CancellationToken ct)
    {
        var json = JsonSerializer.Serialize(payload, Json);
        var hash = Refs.Hash($"{kind}|{json}");
        var now = _clock.UtcNow;

        // Only one live proposal per session: older ones are superseded and can never be confirmed.
        var stale = await _db.PendingActions.Where(a => a.UserId == ctx.UserId && a.SessionId == sessionId && a.Status == PendingActionStatus.Pending).ToListAsync(ct);
        var same = stale.FirstOrDefault(a => a.PayloadHash == hash && a.ExpiresAtUtc > now);
        foreach (var s in stale.Where(s => s != same)) s.Status = PendingActionStatus.Expired;
        if (same != null) { await _db.SaveChangesAsync(ct); return Result<PendingActionDto>.Ok(ToDto(same, details)); }

        var action = new PendingAction
        {
            UserId = ctx.UserId, SessionId = sessionId, Kind = kind, PayloadJson = json, PayloadHash = hash, Summary = summary,
            ExpiresAtUtc = now.AddMinutes(_opt.PendingActionMinutes)
        };
        _db.PendingActions.Add(action);
        await _db.SaveChangesAsync(ct);
        return Result<PendingActionDto>.Ok(ToDto(action, details));
    }

    // ---------------- CONFIRM (human only) ----------------
    public async Task<Result<PendingActionDto>> ConfirmAsync(UserContext ctx, Guid actionId, bool approve, CancellationToken ct)
    {
        var a = await _db.PendingActions.FirstOrDefaultAsync(x => x.Id == actionId, ct);
        if (a == null || a.UserId != ctx.UserId) return Result<PendingActionDto>.Fail(ErrorCodes.NotFound, "Pending action not found.");
        if (a.Status == PendingActionStatus.Pending && a.ExpiresAtUtc <= _clock.UtcNow) a.Status = PendingActionStatus.Expired;
        if (a.Status == PendingActionStatus.Expired) { await _db.SaveChangesAsync(ct); return Result<PendingActionDto>.Fail(ErrorCodes.Expired, "This request expired. Please start again."); }
        if (a.Status != PendingActionStatus.Pending) return Result<PendingActionDto>.Ok(ToDto(a, null)); // idempotent repeat

        a.Status = approve ? PendingActionStatus.Confirmed : PendingActionStatus.Rejected;
        a.ConfirmedAtUtc = approve ? _clock.UtcNow : null;
        _db.AuditLogs.Add(new AuditLog { UserId = ctx.UserId, Action = approve ? "ACTION_CONFIRMED" : "ACTION_REJECTED", EntityType = "PendingAction", EntityId = a.Id.ToString(), Source = "User", Detail = a.Kind.ToString() });
        await _db.SaveChangesAsync(ct);
        return Result<PendingActionDto>.Ok(ToDto(a, null));
    }

    public async Task<Result<PendingActionDto>> GetAsync(UserContext ctx, Guid actionId, CancellationToken ct)
    {
        var a = await _db.PendingActions.AsNoTracking().FirstOrDefaultAsync(x => x.Id == actionId, ct);
        return a == null || a.UserId != ctx.UserId ? Result<PendingActionDto>.Fail(ErrorCodes.NotFound, "Pending action not found.") : Result<PendingActionDto>.Ok(ToDto(a, null));
    }

    // ---------------- EXECUTE ----------------
    public async Task<Result<ActionResultDto>> ExecuteAsync(UserContext ctx, Guid actionId, CancellationToken ct)
    {
        var a = await _db.PendingActions.AsNoTracking().FirstOrDefaultAsync(x => x.Id == actionId, ct);
        if (a == null || a.UserId != ctx.UserId) return Result<ActionResultDto>.Fail(ErrorCodes.NotFound, "Pending action not found.");
        if (a.Status == PendingActionStatus.Executed) return Result<ActionResultDto>.Ok(new ActionResultDto(a.Kind.ToString(), a.ResultReference ?? "", "Already completed.", null));
        if (a.Status != PendingActionStatus.Confirmed)
            return Result<ActionResultDto>.Fail(ErrorCodes.NotConfirmed, a.Status == PendingActionStatus.Expired ? "This request expired." : "The user has not confirmed this action.");
        if (a.ExpiresAtUtc <= _clock.UtcNow) return Result<ActionResultDto>.Fail(ErrorCodes.Expired, "This request expired. Please start again.");

        string? paymentRef = null;
        var result = await TxRunner.RunAsync(_db, async () =>
        {
            // Atomic claim: only one concurrent executor can flip Confirmed -> Executed.
            var claimed = await _db.PendingActions.Where(x => x.Id == actionId && x.Status == PendingActionStatus.Confirmed)
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.Status, PendingActionStatus.Executed).SetProperty(x => x.ExecutedAtUtc, _clock.UtcNow), ct);
            if (claimed == 0) return Result<ActionResultDto>.Fail(ErrorCodes.Conflict, "This action is already being processed.");

            var r = await RunAsync(ctx, a, pr => paymentRef = pr, ct);
            if (r.IsSuccess)
                await _db.PendingActions.Where(x => x.Id == actionId).ExecuteUpdateAsync(s => s.SetProperty(x => x.ResultReference, r.Value!.Reference), ct);
            return r;
        }, () => paymentRef == null ? Task.CompletedTask : _payments.RefundAsync(paymentRef, 0, ct), ct);

        if (!result.IsSuccess)
        {
            // Transaction rolled back, so the claim was undone. Record the terminal failure.
            await _db.PendingActions.Where(x => x.Id == actionId && x.Status == PendingActionStatus.Confirmed)
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.Status, PendingActionStatus.Failed).SetProperty(x => x.FailureReason, result.Error!.Message), ct);
        }
        else await _notify.NotifyAsync(ctx.UserId, "Confirmed", $"{result.Value!.Message} Reference: {result.Value.Reference}", ct);
        return result;
    }

    private async Task<Result<ActionResultDto>> RunAsync(UserContext ctx, PendingAction a, Action<string> onPay, CancellationToken ct)
    {
        switch (a.Kind)
        {
            case PendingActionKind.BookAppointment:
            {
                var r = await _appointments.BookCoreAsync(ctx, JsonSerializer.Deserialize<BookAppointmentPayload>(a.PayloadJson, Json)!, ct);
                return Map(r, v => new ActionResultDto("APPOINTMENT", v.Reference, $"Your appointment with {v.DoctorName} is booked for {v.LocalDisplay}.", v));
            }
            case PendingActionKind.RescheduleAppointment:
            {
                var r = await _appointments.RescheduleCoreAsync(ctx, JsonSerializer.Deserialize<ReschedulePayload>(a.PayloadJson, Json)!, ct);
                return Map(r, v => new ActionResultDto("APPOINTMENT", v.Reference, $"Your appointment is rescheduled to {v.LocalDisplay}.", v));
            }
            case PendingActionKind.CancelAppointment:
            {
                var r = await _appointments.CancelCoreAsync(ctx, JsonSerializer.Deserialize<CancelAppointmentPayload>(a.PayloadJson, Json)!.AppointmentId, ct);
                return Map(r, v => new ActionResultDto("APPOINTMENT", v.Reference, "Your appointment has been cancelled.", v));
            }
            case PendingActionKind.BookTable:
            {
                var r = await _reservations.BookCoreAsync(ctx, JsonSerializer.Deserialize<BookTablePayload>(a.PayloadJson, Json)!, ct);
                return Map(r, v => new ActionResultDto("RESERVATION", v.Reference, $"Your table at {v.RestaurantName} is reserved for {v.LocalDisplay}.", v));
            }
            case PendingActionKind.PlaceOrder:
            {
                var r = await _orders.PlaceCoreAsync(ctx, JsonSerializer.Deserialize<OrderRequest>(a.PayloadJson, Json)!, a.Id.ToString("N"), onPay, ct);
                return Map(r, v => new ActionResultDto("ORDER", v.Reference, $"Your order is confirmed. Total {v.Total:0.00} {v.Currency}.", v));
            }
            case PendingActionKind.CancelOrder:
            {
                var r = await _orders.CancelCoreAsync(ctx, JsonSerializer.Deserialize<CancelOrderPayload>(a.PayloadJson, Json)!.OrderId, ct);
                return Map(r, v => new ActionResultDto("ORDER", v.Reference, "Your order has been cancelled.", v));
            }
            default: return Result<ActionResultDto>.Fail(ErrorCodes.ValidationFailed, "Unsupported action.");
        }
    }

    private static Result<ActionResultDto> Map<T>(Result<T> r, Func<T, ActionResultDto> f) =>
        r.IsSuccess ? Result<ActionResultDto>.Ok(f(r.Value!)) : Result<ActionResultDto>.From(r.Error!);

    private static PendingActionDto ToDto(PendingAction a, object? details) =>
        new(a.Id, a.Kind.ToString().ToUpperInvariant(), a.Summary, DateTime.SpecifyKind(a.ExpiresAtUtc, DateTimeKind.Utc), a.Status.ToString().ToUpperInvariant(), details);
}
