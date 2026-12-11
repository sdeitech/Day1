using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Agent.API.Infrastructure;
using Agent.Shared.Common;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;

namespace Agent.API.Endpoints;

public sealed record DevTokenRequest(string UserName, string Role, string? TenantId);

public static class AuthEndpoints
{
    /// <summary>Development-only token issuer so the platform can be exercised without an identity provider.</summary>
    public static void MapAuthEndpoints(this WebApplication app)
    {
        if (!app.Environment.IsDevelopment()) return;
        app.MapPost("/api/auth/dev-token", (DevTokenRequest request, IOptions<AuthOptions> options) =>
        {
            var userName = (request.UserName ?? string.Empty).Trim();
            if (userName.Length is < 2 or > 64 || !userName.All(c => char.IsLetterOrDigit(c) || c is '.' or '-' or '_' or '@'))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["userName"] = ["2–64 letters, digits, '.', '-', '_' or '@'."] });
            if (!Roles.All.Contains(request.Role))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["role"] = [$"Role must be one of {string.Join(", ", Roles.All)}."] });
            var tenant = string.IsNullOrWhiteSpace(request.TenantId) ? PlatformConstants.DefaultTenantId : request.TenantId.Trim();

            var opts = options.Value;
            var expires = DateTime.UtcNow.AddMinutes(opts.TokenLifetimeMinutes);
            var claims = new List<Claim>
            {
                new(JwtRegisteredClaimNames.Sub, userName), new(ClaimTypes.NameIdentifier, userName), new(ClaimTypes.Name, userName),
                new(ClaimTypes.Role, request.Role), new(PlatformConstants.TenantClaim, tenant),
            };
            var credentials = new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(opts.SigningKey!)), SecurityAlgorithms.HmacSha256);
            var token = new JwtSecurityToken(opts.Issuer, opts.Audience, claims, expires: expires, signingCredentials: credentials);
            return Results.Ok(new
            {
                accessToken = new JwtSecurityTokenHandler().WriteToken(token),
                expiresAt = expires,
                user = new { id = userName, name = userName, roles = new[] { request.Role }, tenantId = tenant },
            });
        }).AllowAnonymous().RequireRateLimiting("auth").WithTags("Auth");
    }
}
