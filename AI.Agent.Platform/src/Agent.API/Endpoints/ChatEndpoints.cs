using System.Text.Json;
using Agent.API.Infrastructure;
using Agent.Application.Abstractions;
using Agent.Application.Contracts;
using Agent.Domain.Entities;
using Agent.Domain.Enums;
using Agent.Domain.Exceptions;
using Agent.Shared.Common;
using Microsoft.EntityFrameworkCore;

namespace Agent.API.Endpoints;

public static class ChatEndpoints
{
    public static void MapChatEndpoints(this WebApplication app)
    {
        var api = app.MapGroup("/api").RequireAuthorization(Policies.Customer).RequireRateLimiting("chat").WithTags("Chat");

        api.MapGet("/agents", async (IAgentDbContext db, IAgentRegistry registry, CancellationToken ct) =>
        {
            var agents = await db.AgentConfigurations.AsNoTracking().Where(a => a.Enabled).OrderBy(a => a.Name).ToListAsync(ct);
            return agents.Where(a => registry.Find(a.AgentType) is not null).Select(a =>
            {
                var def = registry.Find(a.AgentType)!;
                return new AgentSummaryDto(a.Key, a.Name, a.Description, a.AgentType,
                    a.IntegrationMode == IntegrationMode.Mock || def.UsesMockIntegrations,
                    string.IsNullOrWhiteSpace(a.WelcomeMessage) ? def.DefaultWelcomeMessage : a.WelcomeMessage, false);
            });
        });

        api.MapPost("/agents/{agentKey}/conversations", (string agentKey, IAgentOrchestrator orchestrator, CancellationToken ct) =>
            orchestrator.StartConversationAsync(agentKey, "chat", ct));

        api.MapPost("/agents/{agentKey}/conversations/{conversationId:guid}/messages",
            (string agentKey, Guid conversationId, SendMessageRequest request, IAgentOrchestrator orchestrator, CancellationToken ct) =>
                orchestrator.HandleMessageAsync(agentKey, conversationId, request.Message, null, ct));

        api.MapPost("/conversations/{conversationId:guid}/confirmations/{confirmationId:guid}",
            (Guid conversationId, Guid confirmationId, ConfirmationDecisionRequest request, IAgentOrchestrator orchestrator, CancellationToken ct) =>
            {
                var decision = request.Decision?.Trim().ToLowerInvariant();
                if (decision is not ("confirm" or "reject")) throw new ValidationException("Decision must be 'confirm' or 'reject'.");
                return orchestrator.HandleConfirmationAsync(conversationId, confirmationId, decision == "confirm", null, ct);
            });

        api.MapGet("/conversations", async (IAgentDbContext db, ICurrentUser user, CancellationToken ct) =>
        {
            var conversations = await db.Conversations.AsNoTracking().Where(c => c.UserId == user.UserId)
                .OrderByDescending(c => c.LastActivityAt).Take(50).ToListAsync(ct);
            var ids = conversations.Select(c => c.Id).ToList();
            var states = await db.WorkflowInstances.AsNoTracking().Where(w => ids.Contains(w.ConversationId)).ToDictionaryAsync(w => w.ConversationId, w => w.State, ct);
            var previews = await db.ConversationMessages.AsNoTracking()
                .Where(m => ids.Contains(m.ConversationId) && m.Role == MessageRole.User)
                .GroupBy(m => m.ConversationId).Select(g => new { g.Key, Content = g.OrderBy(m => m.Sequence).Select(m => m.Content).First() })
                .ToDictionaryAsync(x => x.Key, x => x.Content, ct);
            return conversations.Select(c => new ConversationSummaryDto(c.Id, c.AgentKey, c.Status.ToString(),
                states.GetValueOrDefault(c.Id).ToString(), c.CreatedAt, c.LastActivityAt,
                previews.TryGetValue(c.Id, out var p) ? (p.Length > 80 ? p[..80] + "…" : p) : null));
        });

        api.MapGet("/conversations/{conversationId:guid}", async (Guid conversationId, IConversationService conversations, IAgentDbContext db, CancellationToken ct) =>
        {
            var conversation = await conversations.GetForUserAsync(conversationId, ct);
            var state = await db.WorkflowInstances.AsNoTracking().Where(w => w.ConversationId == conversationId).Select(w => w.State).FirstOrDefaultAsync(ct);
            var messages = await LoadVisibleMessagesAsync(db, conversationId, ct);
            return new ConversationDetailDto(conversation.Id, conversation.AgentKey, conversation.Status.ToString(), state.ToString(), conversation.IsDemo, messages);
        });

        api.MapDelete("/conversations/{conversationId:guid}", async (Guid conversationId, Agent.Application.Services.IConversationDeletionService deletion, CancellationToken ct) =>
        {
            await deletion.DeleteAsync(conversationId, asAdmin: false, ct);
            return Results.NoContent();
        });

        api.MapPost("/conversations/{conversationId:guid}/feedback",
            async (Guid conversationId, FeedbackRequest request, IConversationService conversations, IAgentDbContext db, ICurrentUser user, CancellationToken ct) =>
            {
                if (request.Rating is not (1 or -1)) throw new ValidationException("Rating must be 1 or -1.");
                var conversation = await conversations.GetForUserAsync(conversationId, ct);
                db.AgentFeedback.Add(new AgentFeedback
                {
                    TenantId = conversation.TenantId, ConversationId = conversationId, MessageId = request.MessageId, UserId = user.UserId,
                    Rating = request.Rating, Comment = request.Comment is { Length: > 2000 } c ? c[..2000] : request.Comment,
                });
                await db.SaveChangesAsync(ct);
                return Results.NoContent();
            });
    }

    public static async Task<IReadOnlyList<MessageDto>> LoadVisibleMessagesAsync(IAgentDbContext db, Guid conversationId, CancellationToken ct)
    {
        var rows = await db.ConversationMessages.AsNoTracking()
            .Where(m => m.ConversationId == conversationId && (m.Role == MessageRole.User || m.Role == MessageRole.Assistant) && m.Content != "")
            .OrderBy(m => m.Sequence).ToListAsync(ct);
        return [.. rows.Select(m => new MessageDto(m.Id, m.Role == MessageRole.User ? "user" : "assistant", m.Content, m.CreatedAt,
            m.BlocksJson is null ? [] : JsonSerializer.Deserialize<List<UiBlock>>(m.BlocksJson, JsonDefaults.Web) ?? []))];
    }
}
