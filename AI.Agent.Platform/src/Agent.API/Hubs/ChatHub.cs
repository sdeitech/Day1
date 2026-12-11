using Agent.API.Infrastructure;
using Agent.Application.Abstractions;
using Agent.Application.Contracts;
using Agent.Shared.Common;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace Agent.API.Hubs;

/// <summary>Real-time chat: streams status and text deltas to the caller, then returns the final ChatResponse.</summary>
[Authorize(Policy = Policies.Customer)]
public sealed class ChatHub(IAgentOrchestrator orchestrator, ITenantContext tenant, PrincipalHolder principal) : Hub
{
    public async Task<ChatResponse> SendMessage(string agentKey, Guid conversationId, string message)
    {
        // Hub invocations get their own DI scope: bind identity and tenant explicitly.
        var user = Context.User!;
        principal.Principal = user;
        tenant.Set(user.FindFirst(PlatformConstants.TenantClaim)?.Value ?? throw new HubException("Tenant claim missing."));

        var sink = new HubSink(Clients.Caller, conversationId);
        try
        {
            var response = await orchestrator.HandleMessageAsync(agentKey, conversationId, message, sink, Context.ConnectionAborted);
            await Clients.Caller.SendAsync("completed", response);
            return response;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            var (_, title, detail) = ProblemExceptionHandler.Map(ex);
            await Clients.Caller.SendAsync("error", new { conversationId, message = detail ?? title });
            throw new HubException(detail ?? title);
        }
    }

    private sealed class HubSink(ISingleClientProxy caller, Guid conversationId) : IChatEventSink
    {
        public Task StatusAsync(string text) => caller.SendAsync("status", new { conversationId, text });
        public Task DeltaAsync(string text) => caller.SendAsync("delta", new { conversationId, text });
    }
}
