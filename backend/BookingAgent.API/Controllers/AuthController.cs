using BookingAgent.API.Common;
using BookingAgent.Application.Contracts;
using BookingAgent.Application.Services;
using FluentValidation;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace BookingAgent.API.Controllers;

[ApiController, Route("api/auth"), EnableRateLimiting("auth")]
public class AuthController : ApiController
{
    private readonly AuthService _auth;
    private readonly IValidator<RegisterRequest> _val;
    public AuthController(AuthService auth, IValidator<RegisterRequest> val) { _auth = auth; _val = val; }

    [HttpPost("register"), AllowAnonymous]
    public async Task<IActionResult> Register(RegisterRequest req, CancellationToken ct) =>
        await ValidateAsync(_val, req, ct) ?? ToResponse(await _auth.RegisterAsync(req, ct), 201);

    [HttpPost("login"), AllowAnonymous]
    public async Task<IActionResult> Login(LoginRequest req, CancellationToken ct) => ToResponse(await _auth.LoginAsync(req, ct));

    /// <summary>Only exists when Demo:Anonymous=true. Never enable in production.</summary>
    [HttpPost("anonymous"), AllowAnonymous]
    public async Task<IActionResult> Anonymous([FromServices] IConfiguration cfg, CancellationToken ct) =>
        cfg.GetValue("Demo:Anonymous", false) ? ToResponse(await _auth.IssueForEmailAsync("demo@bookingagent.local", ct)) : NotFound();

    [HttpGet("me"), Authorize]
    public async Task<IActionResult> Me(CancellationToken ct) => ToResponse(await _auth.GetProfileAsync(Ctx.UserId, ct));
}
