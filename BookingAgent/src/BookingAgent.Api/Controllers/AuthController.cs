using System.ComponentModel.DataAnnotations;
using System.Text.RegularExpressions;
using BookingAgent.Api.Infrastructure;
using BookingAgent.Core.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;

namespace BookingAgent.Api.Controllers;

/// <param name="DoctorId">Development only: sign in as that demo doctor so the schedule screen can be tried.</param>
public sealed record DevLoginRequest([Required, StringLength(40, MinimumLength = 2)] string DisplayName, int? DoctorId = null);

public sealed record DevDoctor(int Id, string Name, string Specialty, string Clinic);

/// <param name="DoctorId">Set when the account is a doctor, so the UI can show the schedule screen. The server still checks every call.</param>
public sealed record LoginResponse(string Token, string UserId, DateTime ExpiresUtc, int? DoctorId = null);

[ApiController]
[Route("api/auth")]
public sealed partial class AuthController(
    IOptions<JwtOptions> jwt, IWebHostEnvironment env, IDoctorScheduleService doctors, IAppointmentService appointments) : ControllerBase
{
    /// <summary>
    /// DEVELOPMENT ONLY. Issues a token for any display name so the sample runs without an identity provider.
    /// It does not exist outside the Development environment; production must use the real ClinTic/IdP login.
    /// </summary>
    [HttpPost("dev-login")]
    public async Task<ActionResult<LoginResponse>> DevLogin([FromBody] DevLoginRequest request, CancellationToken ct)
    {
        if (!env.IsDevelopment())
            return NotFound();

        if (request.DoctorId is { } doctorId)
        {
            var (doctorUserId, doctorName) = await doctors.GetDevAccountAsync(doctorId, ct);
            var (doctorToken, doctorExpires) = jwt.Value.IssueToken(doctorUserId, doctorName);
            return new LoginResponse(doctorToken, doctorUserId, doctorExpires, doctorId);
        }

        var slug = NonAlphanumeric().Replace(request.DisplayName.Trim().ToLowerInvariant(), "-").Trim('-');
        if (slug.Length == 0)
            return BadRequest(new ProblemDetails { Status = 400, Title = "Display name must contain letters or digits." });

        var userId = $"dev-{slug}";
        var (token, expires) = jwt.Value.IssueToken(userId, request.DisplayName.Trim());
        return new LoginResponse(token, userId, expires);
    }

    /// <summary>DEVELOPMENT ONLY. The demo doctors, so the sign-in screen can offer "I'm a doctor".</summary>
    [HttpGet("dev-doctors")]
    public async Task<ActionResult<IReadOnlyList<DevDoctor>>> DevDoctors(CancellationToken ct)
    {
        if (!env.IsDevelopment())
            return NotFound();

        var all = await appointments.SearchDoctorsAsync(null, null, ct);
        return all.Select(d => new DevDoctor(d.Id, d.Name, d.Specialty, d.Clinic)).ToList();
    }

    [GeneratedRegex("[^a-z0-9]+")]
    private static partial Regex NonAlphanumeric();
}
