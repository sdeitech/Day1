using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Platform.Application.Abstractions.Security;

namespace Platform.Infrastructure.Security;

/// <summary>Reads identity from the validated JWT principal. Nothing is trusted from request bodies.</summary>
public sealed class CurrentUser : ICurrentUser
{
    private readonly IHttpContextAccessor _accessor;

    public CurrentUser(IHttpContextAccessor accessor) => _accessor = accessor;

    private ClaimsPrincipal? Principal => _accessor.HttpContext?.User;

    public Guid? UserId
    {
        get
        {
            var raw = Principal?.FindFirstValue(ClaimTypes.NameIdentifier)
                      ?? Principal?.FindFirstValue("sub");
            return Guid.TryParse(raw, out var id) ? id : null;
        }
    }

    public string? Email => Principal?.FindFirstValue(ClaimTypes.Email) ?? Principal?.FindFirstValue("email");

    public string? DisplayName => Principal?.FindFirstValue(ClaimTypes.Name) ?? Principal?.FindFirstValue("name");

    public string? IpAddress => _accessor.HttpContext?.Connection.RemoteIpAddress?.ToString();

    public string? CorrelationId
    {
        get
        {
            var context = _accessor.HttpContext;
            if (context is null)
            {
                return null;
            }

            if (context.Request.Headers.TryGetValue("X-Correlation-Id", out var header) &&
                !string.IsNullOrWhiteSpace(header))
            {
                return header.ToString().Length > 100 ? header.ToString()[..100] : header.ToString();
            }

            return context.TraceIdentifier;
        }
    }

    public bool IsAuthenticated => Principal?.Identity?.IsAuthenticated ?? false;

    public bool IsInRole(string roleName) => Principal?.IsInRole(roleName) ?? false;
}
