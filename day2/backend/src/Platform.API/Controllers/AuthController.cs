using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Platform.Application.Abstractions.Security;
using Platform.Application.DTOs;

namespace Platform.API.Controllers;

[Route("api/v1/auth")]
public sealed class AuthController : ApiControllerBase
{
    private readonly IAuthService _auth;

    public AuthController(IAuthService auth) => _auth = auth;

    [HttpPost("login")]
    [AllowAnonymous]
    [EnableRateLimiting("auth")]
    [ProducesResponseType(typeof(LoginResponse), StatusCodes.Status200OK)]
    public async Task<ActionResult<LoginResponse>> Login([FromBody] LoginRequest request,
        CancellationToken cancellationToken)
    {
        var result = await _auth.LoginAsync(request.Email, request.Password, CurrentUser.IpAddress,
            cancellationToken);
        return Ok(ToResponse(result));
    }

    [HttpPost("refresh")]
    [AllowAnonymous]
    [EnableRateLimiting("auth")]
    [ProducesResponseType(typeof(LoginResponse), StatusCodes.Status200OK)]
    public async Task<ActionResult<LoginResponse>> Refresh([FromBody] RefreshRequest request,
        CancellationToken cancellationToken)
    {
        var result = await _auth.RefreshAsync(request.RefreshToken, CurrentUser.IpAddress, cancellationToken);
        return Ok(ToResponse(result));
    }

    [HttpPost("logout")]
    [Authorize]
    public async Task<IActionResult> Logout([FromBody] LogoutRequest request, CancellationToken cancellationToken)
    {
        await _auth.LogoutAsync(request.RefreshToken, cancellationToken);
        return NoContent();
    }

    [HttpGet("me")]
    [Authorize]
    [ProducesResponseType(typeof(AuthenticatedUserDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<AuthenticatedUserDto>> Me(CancellationToken cancellationToken)
    {
        var user = await _auth.GetCurrentAsync(cancellationToken);
        return Ok(new AuthenticatedUserDto(user.Id, user.Email, user.DisplayName, user.Roles));
    }

    private static LoginResponse ToResponse(LoginResult result) =>
        new(result.AccessToken, result.AccessTokenExpiresAtUtc, result.RefreshToken,
            result.RefreshTokenExpiresAtUtc,
            new AuthenticatedUserDto(result.User.Id, result.User.Email, result.User.DisplayName, result.User.Roles));
}
