using Microsoft.AspNetCore.Mvc;
using Platform.Application.Abstractions.Security;

namespace Platform.API.Controllers;

[ApiController]
[Produces("application/json")]
public abstract class ApiControllerBase : ControllerBase
{
    private ICurrentUser? _currentUser;

    protected ICurrentUser CurrentUser =>
        _currentUser ??= HttpContext.RequestServices.GetRequiredService<ICurrentUser>();

    protected string? CorrelationId => HttpContext.TraceIdentifier;

    protected Guid RequireUserId()
    {
        return CurrentUser.UserId ??
               throw new Platform.Shared.Primitives.UnauthorizedException(
                   "The request is not associated with an authenticated user.");
    }
}
