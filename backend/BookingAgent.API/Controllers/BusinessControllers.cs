using BookingAgent.API.Common;
using BookingAgent.Application.Common;
using BookingAgent.Application.Contracts;
using BookingAgent.Application.Services;
using BookingAgent.Domain.Enums;
using FluentValidation;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace BookingAgent.API.Controllers;

[ApiController, Authorize, Route("api/appointments")]
public class AppointmentsController : ApiController
{
    private readonly AppointmentService _svc;
    private readonly IValidator<AppointmentRequest> _val;
    public AppointmentsController(AppointmentService svc, IValidator<AppointmentRequest> val) { _svc = svc; _val = val; }

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] bool upcoming = false, [FromQuery] bool all = false, CancellationToken ct = default) =>
        Ok(await _svc.ListAsync(Ctx, upcoming, all, ct));

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id, CancellationToken ct) => ToResponse(await _svc.GetAsync(Ctx, id, ct));

    /// <summary>Direct booking from a form. Requires the user's own authenticated request; supports Idempotency-Key.</summary>
    [HttpPost]
    public async Task<IActionResult> Create(AppointmentRequest req, [FromHeader(Name = "Idempotency-Key")] string? key, CancellationToken ct) =>
        await ValidateAsync(_val, req, ct) ?? ToResponse(await _svc.BookAsync(Ctx, req, key, ct), 201);

    [HttpPut("{id:guid}")]
    public async Task<IActionResult> Reschedule(Guid id, RescheduleRequest req, CancellationToken ct) =>
        ToResponse(await _svc.RescheduleAsync(Ctx, id, req, ct));

    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Cancel(Guid id, CancellationToken ct) => ToResponse(await _svc.CancelAsync(Ctx, id, ct));
}

[ApiController, Authorize, Route("api/orders")]
public class OrdersController : ApiController
{
    private readonly OrderService _svc;
    private readonly IValidator<OrderRequest> _val;
    public OrdersController(OrderService svc, IValidator<OrderRequest> val) { _svc = svc; _val = val; }

    [HttpGet]
    public async Task<IActionResult> List([FromQuery] bool all = false, CancellationToken ct = default) => Ok(await _svc.ListAsync(Ctx, all, ct));

    [HttpGet("{id:guid}")]
    public async Task<IActionResult> Get(Guid id, CancellationToken ct) => ToResponse(await _svc.GetAsync(Ctx, id, ct));

    [HttpGet("by-reference/{reference}")]
    public async Task<IActionResult> ByReference(string reference, CancellationToken ct) => ToResponse(await _svc.GetByReferenceAsync(Ctx, reference, ct));

    [HttpPost]
    public async Task<IActionResult> Create(OrderRequest req, [FromHeader(Name = "Idempotency-Key")] string? key, CancellationToken ct) =>
        await ValidateAsync(_val, req, ct) ?? ToResponse(await _svc.PlaceAsync(Ctx, req, key, ct), 201);

    [HttpPost("quote")]
    public async Task<IActionResult> Quote(OrderRequest req, CancellationToken ct)
    {
        var bad = await ValidateAsync(_val, req, ct);
        if (bad != null) return bad;
        var r = await _svc.QuoteAsync(req, ct);
        return r.IsSuccess ? Ok(r.Value!.Quote) : Problem(r.Error!);
    }

    [HttpPost("{id:guid}/cancel")]
    public async Task<IActionResult> Cancel(Guid id, CancellationToken ct) => ToResponse(await _svc.CancelAsync(Ctx, id, ct));

    public sealed record StatusRequest(OrderStatus Status);

    [HttpPut("{id:guid}/status"), Authorize(Roles = "Staff,Admin")]
    public async Task<IActionResult> UpdateStatus(Guid id, StatusRequest req, CancellationToken ct) =>
        ToResponse(await _svc.UpdateStatusAsync(Ctx, id, req.Status, ct));
}

[ApiController, Authorize, Route("api/reservations")]
public class ReservationsController : ApiController
{
    private readonly ReservationService _svc;
    private readonly IValidator<ReservationRequest> _val;
    public ReservationsController(ReservationService svc, IValidator<ReservationRequest> val) { _svc = svc; _val = val; }

    [HttpGet] public async Task<IActionResult> List(CancellationToken ct) => Ok(await _svc.ListAsync(Ctx, ct));

    [HttpPost]
    public async Task<IActionResult> Create(ReservationRequest req, CancellationToken ct) =>
        await ValidateAsync(_val, req, ct) ?? ToResponse(await _svc.BookAsync(Ctx, req, ct), 201);

    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Cancel(Guid id, CancellationToken ct) =>
        ToResponse(await _svc.CancelAsync(Ctx, id, ct));
}

[ApiController, Authorize, Route("api/availability")]
public class AvailabilityController : ApiController
{
    private readonly AvailabilityService _svc;
    private readonly IValidator<AvailabilitySearchRequest> _val;
    public AvailabilityController(AvailabilityService svc, IValidator<AvailabilitySearchRequest> val) { _svc = svc; _val = val; }

    [HttpPost("search")]
    public async Task<IActionResult> Search(AvailabilitySearchRequest req, CancellationToken ct)
    {
        var bad = await ValidateAsync(_val, req, ct);
        if (bad != null) return bad;
        if (!DateOnly.TryParseExact(req.Date, "yyyy-MM-dd", out var date))
            return Problem(new OperationError { Code = ErrorCodes.ValidationFailed, Message = "Date is not a valid calendar date." });
        var filter = AvailabilityService.ParseFilter(req.TimePreference, req.After, req.Before);

        if (req.Domain == "CLINIC")
            return ToResponse(await _svc.GetSlotsAsync(req.Specialty, req.DoctorId, date, filter, 12, ct));
        if (req.RestaurantId == null)
            return Problem(new OperationError { Code = ErrorCodes.ValidationFailed, Message = "restaurantId is required." });
        return ToResponse(await _svc.GetTablesAsync(req.RestaurantId.Value, date, req.PartySize ?? 2, filter, 12, ct));
    }
}

[ApiController, Authorize, Route("api/catalog")]
public class CatalogController : ApiController
{
    private readonly CatalogService _svc;
    private readonly AvailabilityService _avail;
    public CatalogController(CatalogService svc, AvailabilityService avail) { _svc = svc; _avail = avail; }

    [HttpGet("services")] public async Task<IActionResult> Services(CancellationToken ct) => Ok(await _avail.GetClinicServicesAsync(ct));
    [HttpGet("doctors")]
    public async Task<IActionResult> Doctors([FromQuery] string? specialty, [FromQuery] string? name, [FromQuery] Guid? clinicId, CancellationToken ct) =>
        Ok(await _avail.SearchDoctorsAsync(specialty, name, clinicId, ct));
    [HttpGet("restaurants")] public async Task<IActionResult> Restaurants([FromQuery] string? query, CancellationToken ct) => Ok(await _svc.GetRestaurantsAsync(query, ct));
    [HttpGet("restaurants/{id:guid}/menu")] public async Task<IActionResult> Menu(Guid id, CancellationToken ct) => Ok(await _svc.GetMenuAsync(id, ct));
    [HttpGet("restaurants/{id:guid}/delivery-options")]
    public async Task<IActionResult> Delivery(Guid id, [FromQuery] string? postalCode, CancellationToken ct) => ToResponse(await _svc.GetDeliveryOptionsAsync(id, postalCode, ct));
    [HttpGet("products")] public async Task<IActionResult> Products([FromQuery] string? query, CancellationToken ct) => Ok(await _svc.SearchProductsAsync(query, ct));
}
