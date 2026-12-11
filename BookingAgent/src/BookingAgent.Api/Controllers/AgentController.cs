using System.ComponentModel.DataAnnotations;
using BookingAgent.Api.Infrastructure;
using BookingAgent.Core.Agent;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace BookingAgent.Api.Controllers;

public sealed record StartConversationResponse(Guid ConversationId);

public sealed record SendMessageRequest([Required, StringLength(2000, MinimumLength = 1)] string Text);

public sealed record ResolveActionRequest(bool Approve);

/// <summary>Thin controller: identity comes from the token, everything else is delegated to the orchestrator.</summary>
[ApiController]
[Authorize]
[EnableRateLimiting("agent")]
[Route("api/agent/conversations")]
public sealed class AgentController(IAgentOrchestrator agent) : ControllerBase
{
    [HttpPost]
    public async Task<ActionResult<StartConversationResponse>> Start(CancellationToken ct)
    {
        var id = await agent.StartConversationAsync(User.RequireUserId(), ct);
        return CreatedAtAction(nameof(Get), new { conversationId = id }, new StartConversationResponse(id));
    }

    [HttpGet("{conversationId:guid}")]
    public async Task<ActionResult<ConversationView>> Get(Guid conversationId, CancellationToken ct)
        => await agent.GetConversationAsync(User.RequireUserId(), conversationId, ct);

    [HttpPost("{conversationId:guid}/messages")]
    public async Task<ActionResult<AgentReply>> Send(Guid conversationId, [FromBody] SendMessageRequest request, CancellationToken ct)
        => await agent.SendMessageAsync(User.RequireUserId(), conversationId, request.Text, ct);

    [HttpPost("{conversationId:guid}/actions/{actionId:guid}/resolve")]
    public async Task<ActionResult<AgentReply>> Resolve(Guid conversationId, Guid actionId, [FromBody] ResolveActionRequest request, CancellationToken ct)
        => await agent.ResolveActionAsync(User.RequireUserId(), conversationId, actionId, request.Approve, ct);
}
