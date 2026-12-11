using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using OrderAgent.Web.Agent;
using OrderAgent.Web.Models;

namespace OrderAgent.Web.Controllers;

/// <summary>Chat with the AI order agent. Write actions pause for operator approval.</summary>
[ApiController]
[Route("api/agent")]
[Produces("application/json")]
public class AgentController(IOrderAgentService agent) : ControllerBase
{
    /// <summary>Which agent is running: the built-in one or Claude.</summary>
    [HttpGet("info")]
    public ActionResult<AgentInfo> Info([FromServices] IOptions<AgentOptions> options) =>
        Ok(agent is LocalOrderAgentService
            ? new AgentInfo("local", "Built-in agent")
            : new AgentInfo("claude", options.Value.Model));

    /// <summary>Send a message. Omit conversationId to start a new conversation.</summary>
    [HttpPost("chat")]
    [ProducesResponseType<AgentResponse>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<AgentResponse>> Chat(ChatRequest request, CancellationToken ct) =>
        Ok(await agent.ChatAsync(request.ConversationId, request.Message, ct));

    /// <summary>Approve or reject the actions the agent is waiting on, then let it continue.</summary>
    [HttpPost("conversations/{conversationId}/approvals")]
    [ProducesResponseType<AgentResponse>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<AgentResponse>> Approve(string conversationId, ApprovalRequest request, CancellationToken ct) =>
        Ok(await agent.ResolveApprovalsAsync(conversationId, request.Decisions, ct));

    /// <summary>End a conversation and discard its history.</summary>
    [HttpDelete("conversations/{conversationId}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public IActionResult End(string conversationId) =>
        agent.EndConversation(conversationId) ? NoContent() : NotFound();
}
