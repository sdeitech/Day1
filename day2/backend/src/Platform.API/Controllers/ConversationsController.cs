using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Platform.Application.DTOs;
using Platform.Application.Services.Conversations;
using Platform.Domain.Identity;
using Platform.Shared.Primitives;

namespace Platform.API.Controllers;

/// <summary>
/// Conversational multi-turn form filling. Every response returns the complete, authoritative form
/// state (data + per-field JSON + messages) so the UI never has to guess what changed.
/// </summary>
[Route("api/v1/conversations")]
[Authorize]
[Authorize(Roles = $"{RoleNames.Doctor},{RoleNames.LogisticsOperator},{RoleNames.Administrator}")]
public sealed class ConversationsController : ApiControllerBase
{
    private readonly ConversationService _conversations;

    public ConversationsController(ConversationService conversations) => _conversations = conversations;

    [HttpGet]
    [ProducesResponseType(typeof(PagedResult<ConversationSummaryDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult> List([FromQuery] ConversationListQuery query,
        CancellationToken cancellationToken)
    {
        var page = await _conversations.ListAsync(query, cancellationToken);
        return Ok(page);
    }

    [HttpPost]
    [ProducesResponseType(typeof(ConversationDto), StatusCodes.Status201Created)]
    public async Task<ActionResult<ConversationDto>> Start([FromBody] StartConversationRequest request,
        CancellationToken cancellationToken)
    {
        var conversation = await _conversations.CreateAsync(request, cancellationToken);
        return CreatedAtAction(nameof(Get), new { id = conversation.Id }, conversation);
    }

    [HttpGet("{id:guid}")]
    [ProducesResponseType(typeof(ConversationDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<ConversationDto>> Get(Guid id, CancellationToken cancellationToken) =>
        Ok(await _conversations.GetAsync(id, cancellationToken));

    [HttpGet("{id:guid}/form-state")]
    [ProducesResponseType(typeof(ConversationFormStateDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<ConversationFormStateDto>> FormState(Guid id,
        CancellationToken cancellationToken) =>
        Ok(await _conversations.GetFormStateAsync(id, cancellationToken));

    [HttpPost("{id:guid}/messages")]
    [ProducesResponseType(typeof(ConversationDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<ConversationDto>> AddMessage(Guid id,
        [FromBody] ConversationMessageRequest request, CancellationToken cancellationToken) =>
        Ok(await _conversations.AddMessageAsync(id, request, cancellationToken));

    [HttpPatch("{id:guid}/fields")]
    [ProducesResponseType(typeof(ConversationDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<ConversationDto>> UpdateFields(Guid id,
        [FromBody] ConversationFieldsRequest request, CancellationToken cancellationToken) =>
        Ok(await _conversations.UpdateFieldsAsync(id, request, cancellationToken));

    [HttpPost("{id:guid}/finalize")]
    [ProducesResponseType(typeof(FinalizeConversationResponse), StatusCodes.Status200OK)]
    public async Task<ActionResult<FinalizeConversationResponse>> Finalize(Guid id,
        [FromBody] FinalizeConversationRequest request, CancellationToken cancellationToken) =>
        Ok(await _conversations.FinalizeAsync(id, request, cancellationToken));

    [HttpPost("{id:guid}/cancel")]
    [ProducesResponseType(typeof(ConversationDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<ConversationDto>> Cancel(Guid id, [FromQuery] string? reason,
        CancellationToken cancellationToken) =>
        Ok(await _conversations.CancelAsync(id, reason, cancellationToken));
}
