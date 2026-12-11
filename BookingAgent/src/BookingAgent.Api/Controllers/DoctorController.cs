using System.ComponentModel.DataAnnotations;
using BookingAgent.Api.Infrastructure;
using BookingAgent.Core.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace BookingAgent.Api.Controllers;

public sealed record WorkingHoursRequest(
    DayOfWeek Day,
    [Required, StringLength(5, MinimumLength = 5)] string Start,
    [Required, StringLength(5, MinimumLength = 5)] string End);

public sealed record UpdateScheduleRequest(
    [Range(0, int.MaxValue)] int ExpectedVersion,
    [Range(1, 240)] int SlotMinutes,
    [Required, MaxLength(28)] List<WorkingHoursRequest> Hours);

public sealed record AddTimeOffRequest(DateOnly StartDate, DateOnly EndDate, [StringLength(200)] string? Note);

/// <summary>
/// A doctor managing their own availability. The doctor is derived from the validated token by the service (account
/// link in the database); nothing in a request body or URL can select a different doctor.
/// </summary>
[ApiController]
[Authorize]
[EnableRateLimiting("api")]
[Route("api/doctor")]
public sealed class DoctorController(IDoctorScheduleService doctors) : ControllerBase
{
    [HttpGet("me")]
    public async Task<ActionResult<DoctorProfile>> Me(CancellationToken ct)
        => await doctors.GetProfileAsync(User.RequireUserId(), ct);

    [HttpGet("schedule")]
    public async Task<ActionResult<ScheduleView>> GetSchedule(CancellationToken ct)
        => await doctors.GetScheduleAsync(User.RequireUserId(), ct);

    [HttpPut("schedule")]
    public async Task<ActionResult<ScheduleView>> UpdateSchedule([FromBody] UpdateScheduleRequest request, CancellationToken ct)
        => await doctors.UpdateScheduleAsync(
            User.RequireUserId(),
            new UpdateScheduleCommand(
                request.ExpectedVersion,
                request.SlotMinutes,
                request.Hours.Select(h => new WorkingHoursDto(h.Day, h.Start, h.End)).ToList()),
            ct);

    [HttpPost("time-off")]
    public async Task<ActionResult<TimeOffView>> AddTimeOff([FromBody] AddTimeOffRequest request, CancellationToken ct)
    {
        var created = await doctors.AddTimeOffAsync(User.RequireUserId(), request.StartDate, request.EndDate, request.Note, ct);
        return Created($"/api/doctor/time-off/{created.Id}", created);
    }

    [HttpDelete("time-off/{id:int}")]
    public async Task<IActionResult> RemoveTimeOff(int id, CancellationToken ct)
    {
        await doctors.RemoveTimeOffAsync(User.RequireUserId(), id, ct);
        return NoContent();
    }

    [HttpGet("appointments")]
    public async Task<ActionResult<IReadOnlyList<DoctorAppointmentView>>> Appointments(CancellationToken ct)
        => Ok(await doctors.ListUpcomingAppointmentsAsync(User.RequireUserId(), ct));
}
