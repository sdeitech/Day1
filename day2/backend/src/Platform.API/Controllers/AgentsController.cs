using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Platform.Application.Abstractions.Agents;
using Platform.Application.DTOs;
using Platform.Domain.Identity;
using Platform.Shared.Primitives;

namespace Platform.API.Controllers;

[Route("api/v1/agents")]
[Authorize]
public sealed class AgentsController : ApiControllerBase
{
    private readonly IAgentOrchestrator _orchestrator;

    public AgentsController(IAgentOrchestrator orchestrator) => _orchestrator = orchestrator;

    [HttpGet("definitions")]
    [ProducesResponseType(typeof(AgentCatalogDto), StatusCodes.Status200OK)]
    public ActionResult<AgentCatalogDto> Definitions() =>
        Ok(new AgentCatalogDto(_orchestrator.GetDefinitions(), _orchestrator.GetTools(),
            new[] { "received", "extracted", "validated", "awaiting_human_review", "failed" },
            "Agents prepare data only. A human must approve clinical records or confirm bookings."));

    [HttpGet("tools")]
    [ProducesResponseType(typeof(IReadOnlyList<ToolDefinitionDto>), StatusCodes.Status200OK)]
    public ActionResult<IReadOnlyList<ToolDefinitionDto>> Tools() => Ok(_orchestrator.GetTools());

    [HttpPost("execute")]
    [Authorize(Roles = $"{RoleNames.Doctor},{RoleNames.LogisticsOperator},{RoleNames.Administrator}")]
    [ProducesResponseType(typeof(AgentExecutionDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<AgentExecutionDto>> Execute([FromBody] AgentExecutionRequest request,
        CancellationToken cancellationToken) =>
        Ok(await _orchestrator.ExecuteAsync(request, cancellationToken));

    [HttpGet("executions")]
    [ProducesResponseType(typeof(PagedResult<AgentExecutionSummaryDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult> List([FromQuery] AgentListQuery query,
        CancellationToken cancellationToken) =>
        Ok(await _orchestrator.ListAsync(query, cancellationToken));

    [HttpGet("executions/{id:guid}")]
    [ProducesResponseType(typeof(AgentExecutionDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<AgentExecutionDto>> Get(Guid id, CancellationToken cancellationToken) =>
        Ok(await _orchestrator.GetAsync(id, cancellationToken));
}
