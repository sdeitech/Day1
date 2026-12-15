using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using Platform.Application.Configuration;
using Platform.Application.DTOs;
using Platform.Application.Services;

namespace Platform.API.Controllers;

[Route("api/v1/dashboard")]
[Authorize]
public sealed class DashboardController : ApiControllerBase
{
    private readonly DashboardService _dashboard;

    public DashboardController(DashboardService dashboard) => _dashboard = dashboard;

    [HttpGet]
    [ProducesResponseType(typeof(DashboardSummaryDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<DashboardSummaryDto>> Get(CancellationToken cancellationToken) =>
        Ok(await _dashboard.GetSummaryAsync(cancellationToken));
}

[Route("api/v1/ai")]
[Authorize]
public sealed class AIStatusController : ApiControllerBase
{
    private readonly AIStatusService _status;

    public AIStatusController(AIStatusService status) => _status = status;

    [HttpGet("status")]
    [ProducesResponseType(typeof(AIStatusDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<AIStatusDto>> Get(CancellationToken cancellationToken) =>
        Ok(await _status.GetAsync(cancellationToken));
}

[Route("api/v1/system")]
[Authorize]
public sealed class SystemController : ApiControllerBase
{
    private readonly PlatformInfoOptions _info;

    public SystemController(IOptions<PlatformInfoOptions> info) => _info = info.Value;

    [HttpGet("info")]
    public ActionResult<object> Info() => Ok(new
    {
        product = _info.ProductName,
        version = _info.Version,
        environment = _info.EnvironmentName,
        utcNow = DateTime.UtcNow,
        timeZone = "UTC",
        supportedWorkflows = new[] { "clinical", "logistics" },
        humanApprovalRequired = true
    });
}
