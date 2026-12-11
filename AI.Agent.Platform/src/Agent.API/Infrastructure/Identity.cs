using System.Security.Claims;
using Agent.Application.Abstractions;
using Agent.Shared.Common;

namespace Agent.API.Infrastructure;

/// <summary>Holds the principal for the current scope (HTTP request or SignalR invocation).</summary>
public sealed class PrincipalHolder
{
    public ClaimsPrincipal? Principal { get; set; }
}

public sealed class CurrentUser(IHttpContextAccessor accessor, PrincipalHolder holder) : ICurrentUser
{
    private ClaimsPrincipal? Principal => holder.Principal ?? accessor.HttpContext?.User;

    public bool IsAuthenticated => Principal?.Identity?.IsAuthenticated == true;
    public string UserId => Principal?.FindFirstValue(ClaimTypes.NameIdentifier) ?? Principal?.FindFirstValue("sub") ?? "anonymous";
    public string TenantId => Principal?.FindFirstValue(PlatformConstants.TenantClaim) ?? string.Empty;
    public IReadOnlyList<string> Roles => [.. Principal?.FindAll(ClaimTypes.Role).Select(c => c.Value) ?? []];
    public bool IsInRole(string role) => Principal?.IsInRole(role) == true;
}

public sealed class AuthOptions
{
    public const string Section = "Auth";
    /// <summary>"Development" (self-issued symmetric JWT, dev-token endpoint) or "Oidc" (external OAuth 2.0/OIDC authority).</summary>
    public string Mode { get; set; } = "Development";
    public string Issuer { get; set; } = "agent-platform-dev";
    public string Audience { get; set; } = "agent-platform";
    /// <summary>Development signing key (≥ 32 bytes). Keep in user-secrets; generated per run if missing.</summary>
    public string? SigningKey { get; set; }
    public string? Authority { get; set; }
    public int TokenLifetimeMinutes { get; set; } = 120;
}

public static class Policies
{
    public const string Customer = "customer";
    public const string Admin = "admin";
}
