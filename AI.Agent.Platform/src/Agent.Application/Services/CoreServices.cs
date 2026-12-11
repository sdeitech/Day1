using System.Diagnostics;
using System.Text.Json;
using Agent.Application.Abstractions;
using Agent.Domain.Entities;
using Agent.Domain.Enums;
using Agent.Domain.Exceptions;
using Agent.Shared.Common;
using Agent.Shared.Security;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace Agent.Application.Services;

public sealed class AgentConfigurationService(IAgentDbContext db, IMemoryCache cache, ITenantContext tenant, IAgentRegistry agents)
    : IAgentConfigurationService
{
    private static readonly TimeSpan CacheTtl = TimeSpan.FromSeconds(60);

    public async Task<AgentConfiguration> GetEnabledAsync(string agentKey, CancellationToken ct)
    {
        var agent = await FindAsync(agentKey, ct) ?? throw new NotFoundException("Agent", agentKey);
        if (!agent.Enabled) throw new ForbiddenException($"Agent '{agentKey}' is disabled.");
        if (agents.Find(agent.AgentType) is null) throw new DomainException("agent_type_missing", $"Agent type '{agent.AgentType}' is not registered.");
        return agent;
    }

    public Task<AgentConfiguration?> FindAsync(string agentKey, CancellationToken ct) =>
        cache.GetOrCreateAsync(Key(tenant.TenantId, agentKey), entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = CacheTtl;
            return db.AgentConfigurations.AsNoTracking().FirstOrDefaultAsync(a => a.Key == agentKey, ct);
        });

    public async Task<string> GetActivePromptAsync(AgentConfiguration agent, CancellationToken ct)
    {
        var prompt = await cache.GetOrCreateAsync(Key(agent.TenantId, agent.Key) + ":prompt", async entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = CacheTtl;
            return await db.AgentPromptVersions.AsNoTracking()
                .Where(p => p.AgentConfigurationId == agent.Id && p.IsActive)
                .Select(p => p.Content).FirstOrDefaultAsync(ct);
        });
        return prompt ?? agents.Find(agent.AgentType)?.DefaultSystemPrompt ?? string.Empty;
    }

    public async Task<IReadOnlyDictionary<string, IReadOnlyList<string>>> GetToolPermissionsAsync(AgentConfiguration agent, CancellationToken ct)
    {
        var result = await cache.GetOrCreateAsync(Key(agent.TenantId, agent.Key) + ":tools", async entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = CacheTtl;
            var tools = await db.AgentTools.AsNoTracking().Include(t => t.Permissions)
                .Where(t => t.AgentConfigurationId == agent.Id && t.Enabled).ToListAsync(ct);
            return (IReadOnlyDictionary<string, IReadOnlyList<string>>)tools.ToDictionary(
                t => t.Name, t => (IReadOnlyList<string>)[.. t.Permissions.Select(p => p.Role)]);
        });
        return result!;
    }

    public void Invalidate(string tenantId, string agentKey)
    {
        var key = Key(tenantId, agentKey);
        cache.Remove(key);
        cache.Remove(key + ":prompt");
        cache.Remove(key + ":tools");
    }

    private static string Key(string tenantId, string agentKey) => $"agentcfg:{tenantId}:{agentKey}";
}

public sealed class ConversationService(IAgentDbContext db, ICurrentUser user) : IConversationService
{
    public async Task<Conversation> StartAsync(AgentConfiguration agent, string userId, string channel, bool isDemo, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        var conversation = new Conversation
        {
            TenantId = agent.TenantId,
            AgentConfigurationId = agent.Id,
            AgentKey = agent.Key,
            UserId = userId,
            Channel = channel,
            IsDemo = isDemo,
            LastActivityAt = now,
            ExpiresAt = now.AddMinutes(agent.SessionTimeoutMinutes),
        };
        db.Conversations.Add(conversation);
        db.ConversationSessions.Add(new ConversationSession
        {
            TenantId = agent.TenantId, ConversationId = conversation.Id, UserId = userId, Channel = channel,
            ExpiresAt = conversation.ExpiresAt,
        });
        db.WorkflowInstances.Add(new WorkflowInstance { TenantId = agent.TenantId, ConversationId = conversation.Id, AgentKey = agent.Key });
        await db.SaveChangesAsync(ct);
        return conversation;
    }

    public async Task<Conversation> GetForUserAsync(Guid conversationId, CancellationToken ct)
    {
        var conversation = await db.Conversations.FirstOrDefaultAsync(c => c.Id == conversationId, ct)
                           ?? throw new NotFoundException("Conversation", conversationId.ToString());
        var privileged = user.IsInRole(Roles.Admin) || user.IsInRole(Roles.Staff);
        if (!privileged && conversation.UserId != user.UserId)
            throw new NotFoundException("Conversation", conversationId.ToString()); // do not reveal existence
        return conversation;
    }

    public async Task<ConversationMessage> AppendAsync(Conversation conversation, MessageRole role, string content, CancellationToken ct,
        IReadOnlyList<LlmToolCall>? toolCalls = null, string? toolCallId = null, string? toolName = null,
        IReadOnlyList<UiBlock>? blocks = null, LlmUsage? usage = null)
    {
        conversation.MessageCount++;
        conversation.LastActivityAt = DateTime.UtcNow;
        var message = new ConversationMessage
        {
            TenantId = conversation.TenantId,
            ConversationId = conversation.Id,
            Role = role,
            Content = content,
            ToolCallsJson = toolCalls is { Count: > 0 } ? JsonSerializer.Serialize(toolCalls) : null,
            ToolCallId = toolCallId,
            ToolName = toolName,
            BlocksJson = blocks is { Count: > 0 } ? JsonSerializer.Serialize(blocks, JsonDefaults.Web) : null,
            PromptTokens = usage?.PromptTokens ?? 0,
            CompletionTokens = usage?.CompletionTokens ?? 0,
            Sequence = conversation.MessageCount,
        };
        db.ConversationMessages.Add(message);
        await db.SaveChangesAsync(ct);
        return message;
    }

    public async Task<IReadOnlyList<LlmMessage>> GetHistoryAsync(Guid conversationId, int maxMessages, CancellationToken ct)
    {
        var recent = await db.ConversationMessages.AsNoTracking()
            .Where(m => m.ConversationId == conversationId && m.Role != MessageRole.System)
            .OrderByDescending(m => m.Sequence).Take(maxMessages).ToListAsync(ct);
        recent.Reverse();

        // Never start with a tool result or an assistant tool-call fragment: cut at the first user message.
        var firstUser = recent.FindIndex(m => m.Role == MessageRole.User);
        if (firstUser > 0) recent = recent[firstUser..];
        else if (firstUser < 0) recent = [];

        var result = new List<LlmMessage>(recent.Count);
        foreach (var m in recent)
        {
            switch (m.Role)
            {
                case MessageRole.User:
                    result.Add(new LlmMessage(LlmRoles.User, m.Content));
                    break;
                case MessageRole.Assistant:
                    var calls = m.ToolCallsJson is null ? null : JsonSerializer.Deserialize<List<LlmToolCall>>(m.ToolCallsJson);
                    result.Add(new LlmMessage(LlmRoles.Assistant, m.Content, calls));
                    break;
                case MessageRole.Tool:
                    result.Add(new LlmMessage(LlmRoles.Tool, m.Content, ToolCallId: m.ToolCallId, Name: m.ToolName));
                    break;
            }
        }
        return result;
    }
}

public sealed class WorkflowEngine(IAgentDbContext db) : IWorkflowEngine
{
    public async Task<WorkflowContext> LoadAsync(Conversation conversation, CancellationToken ct)
    {
        var instance = await db.WorkflowInstances.FirstOrDefaultAsync(w => w.ConversationId == conversation.Id, ct);
        if (instance is null)
        {
            instance = new WorkflowInstance { TenantId = conversation.TenantId, ConversationId = conversation.Id, AgentKey = conversation.AgentKey };
            db.WorkflowInstances.Add(instance);
            await db.SaveChangesAsync(ct);
        }

        var data = JsonSerializer.Deserialize<Dictionary<string, string>>(instance.CollectedDataJson) ?? [];
        var context = new WorkflowContext(conversation.Id, conversation.AgentKey, instance.State, data);
        context.Restore(instance.Intent, instance.VerifiedSubjectId, instance.VerifiedSubjectType,
            instance.PendingConfirmationId, instance.LastTransactionReference);
        return context;
    }

    public async Task SaveAsync(WorkflowContext context, CancellationToken ct)
    {
        if (!context.IsDirty) return;
        var instance = await db.WorkflowInstances.FirstAsync(w => w.ConversationId == context.ConversationId, ct);
        instance.State = context.State;
        instance.Intent = context.Intent;
        instance.CollectedDataJson = context.SerializeData();
        if (context.VerifiedSubjectId is not null && instance.VerifiedSubjectId != context.VerifiedSubjectId)
            instance.VerifiedAt = DateTime.UtcNow;
        instance.VerifiedSubjectId = context.VerifiedSubjectId;
        instance.VerifiedSubjectType = context.VerifiedSubjectType;
        instance.PendingConfirmationId = context.PendingConfirmationId;
        instance.LastTransactionReference = context.LastTransactionReference;
        instance.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct); // xmin concurrency token rejects lost updates
        context.ClearDirty();
    }

    public IReadOnlyList<string> GetMissingFields(AgentConfiguration agent, WorkflowContext context) =>
        [.. agent.RequiredFields.Where(f => string.IsNullOrWhiteSpace(context.Get(f)))];
}

public sealed class ConfirmationService(IAgentDbContext db) : IConfirmationService
{
    private static readonly TimeSpan DefaultTtl = TimeSpan.FromMinutes(10);

    public async Task<(ConfirmationRecord Record, UiBlock Block)> CreateAsync(ToolContext context, ConfirmationRequest request, CancellationToken ct)
    {
        await SupersedePendingAsync(context.Workflow, ct);

        var payloadJson = JsonSerializer.Serialize(request.Payload, JsonDefaults.Web);
        var record = new ConfirmationRecord
        {
            TenantId = context.TenantId,
            ConversationId = context.ConversationId,
            Kind = request.Kind,
            CommitToolName = request.CommitToolName,
            PayloadJson = payloadJson,
            PayloadHash = Hashing.Sha256(payloadJson),
            Summary = request.Summary,
            DetailsJson = JsonSerializer.Serialize(request.Details),
            ExpiresAt = DateTime.UtcNow.Add(request.Ttl ?? DefaultTtl),
        };
        db.ConfirmationRecords.Add(record);
        await db.SaveChangesAsync(ct);

        context.Workflow.SetPendingConfirmation(record.Id);
        context.Workflow.TransitionTo(WorkflowState.AwaitingConfirmation);

        var block = new UiBlock(UiBlockTypes.Confirmation, "Please review and confirm", new
        {
            confirmationId = record.Id,
            kind = record.Kind,
            summary = record.Summary,
            details = request.Details,
            expiresAt = record.ExpiresAt,
        });
        return (record, block);
    }

    public async Task<ConfirmationRecord?> GetPendingAsync(WorkflowContext workflow, CancellationToken ct)
    {
        if (workflow.PendingConfirmationId is not { } id) return null;
        var record = await db.ConfirmationRecords.FirstOrDefaultAsync(c => c.Id == id && c.ConversationId == workflow.ConversationId, ct);
        if (record is null || record.Status != ConfirmationStatus.Pending) return null;
        if (record.ExpiresAt < DateTime.UtcNow)
        {
            record.Status = ConfirmationStatus.Expired;
            await db.SaveChangesAsync(ct);
            return null;
        }
        return record;
    }

    public async Task<ConfirmationRecord> AcceptAsync(WorkflowContext workflow, Guid confirmationId, string userId, string channel, CancellationToken ct)
    {
        var record = await db.ConfirmationRecords.FirstOrDefaultAsync(c => c.Id == confirmationId && c.ConversationId == workflow.ConversationId, ct)
                     ?? throw new NotFoundException("Confirmation", confirmationId.ToString());

        if (record.Status == ConfirmationStatus.Executed || record.Status == ConfirmationStatus.Accepted)
            return record; // idempotent: the caller resolves the stored transaction
        if (record.Status != ConfirmationStatus.Pending)
            throw new ConflictException($"This confirmation is no longer valid ({record.Status}). Please review the latest summary.");
        if (workflow.PendingConfirmationId != record.Id)
            throw new ConflictException("The booking details changed after this summary was shown. Please review the latest summary.");
        if (record.ExpiresAt < DateTime.UtcNow)
        {
            record.Status = ConfirmationStatus.Expired;
            await db.SaveChangesAsync(ct);
            throw new ConflictException("This confirmation has expired. Please ask for a fresh summary.");
        }
        if (Hashing.Sha256(record.PayloadJson) != record.PayloadHash)
            throw new ConflictException("Confirmation integrity check failed.");

        record.Status = ConfirmationStatus.Accepted;
        record.DecidedAt = DateTime.UtcNow;
        record.DecidedBy = userId;
        record.DecisionChannel = channel;
        await db.SaveChangesAsync(ct);
        return record;
    }

    public async Task RejectAsync(WorkflowContext workflow, Guid confirmationId, string userId, string channel, CancellationToken ct)
    {
        var record = await db.ConfirmationRecords.FirstOrDefaultAsync(c => c.Id == confirmationId && c.ConversationId == workflow.ConversationId, ct)
                     ?? throw new NotFoundException("Confirmation", confirmationId.ToString());
        if (record.Status != ConfirmationStatus.Pending) return;
        record.Status = ConfirmationStatus.Rejected;
        record.DecidedAt = DateTime.UtcNow;
        record.DecidedBy = userId;
        record.DecisionChannel = channel;
        await db.SaveChangesAsync(ct);
        workflow.SetPendingConfirmation(null);
        if (workflow.State == WorkflowState.AwaitingConfirmation)
            workflow.TransitionTo(WorkflowState.RequiresClarification);
    }

    public async Task SupersedePendingAsync(WorkflowContext workflow, CancellationToken ct)
    {
        var pending = await db.ConfirmationRecords
            .Where(c => c.ConversationId == workflow.ConversationId && c.Status == ConfirmationStatus.Pending).ToListAsync(ct);
        foreach (var record in pending) record.Status = ConfirmationStatus.Superseded;
        if (pending.Count > 0) await db.SaveChangesAsync(ct);
        if (workflow.PendingConfirmationId is not null) workflow.SetPendingConfirmation(null);
    }

    public async Task MarkExecutedAsync(ConfirmationRecord record, CancellationToken ct)
    {
        record.Status = ConfirmationStatus.Executed;
        await db.SaveChangesAsync(ct);
    }

    public T ReadPayload<T>(ConfirmationRecord record) =>
        JsonSerializer.Deserialize<T>(record.PayloadJson, JsonDefaults.Web)
        ?? throw new ValidationException("Confirmation payload is invalid.");
}

public sealed class HumanHandoverService(IAgentDbContext db, IAuditService audit) : IHumanHandoverService
{
    public async Task<HumanHandoverRequest> RequestAsync(WorkflowContext workflow, string reason, HandoverPriority priority, CancellationToken ct)
    {
        var conversation = await db.Conversations.FirstAsync(c => c.Id == workflow.ConversationId, ct);
        var existing = await db.HumanHandoverRequests.FirstOrDefaultAsync(h => h.ConversationId == conversation.Id && h.Status != HandoverStatus.Resolved, ct);
        if (existing is not null)
        {
            if (priority > existing.Priority) { existing.Priority = priority; await db.SaveChangesAsync(ct); }
            return existing;
        }

        var request = new HumanHandoverRequest
        {
            TenantId = conversation.TenantId,
            ConversationId = conversation.Id,
            AgentKey = conversation.AgentKey,
            Reason = SensitiveDataMasker.Truncate(reason, 500),
            Priority = priority,
        };
        db.HumanHandoverRequests.Add(request);
        conversation.Status = ConversationStatus.HandedOver;
        if (workflow.State is not (WorkflowState.TransactionExecuting or WorkflowState.TransactionStatusUnknown))
            workflow.TransitionTo(WorkflowState.RequiresHumanIntervention);
        await db.SaveChangesAsync(ct);
        await audit.LogAsync("handover.requested", nameof(HumanHandoverRequest), request.Id.ToString(), new { priority = priority.ToString() }, ct);
        return request;
    }

    public async Task<HumanHandoverRequest> AssignAsync(Guid handoverId, string staffUserId, CancellationToken ct)
    {
        var request = await db.HumanHandoverRequests.FirstOrDefaultAsync(h => h.Id == handoverId, ct)
                      ?? throw new NotFoundException("Handover", handoverId.ToString());
        if (request.Status == HandoverStatus.Resolved) throw new ConflictException("Handover is already resolved.");
        request.Status = HandoverStatus.Assigned;
        request.AssignedTo = staffUserId;
        request.AssignedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        await audit.LogAsync("handover.assigned", nameof(HumanHandoverRequest), request.Id.ToString(), null, ct);
        return request;
    }

    public async Task<HumanHandoverRequest> ResolveAsync(Guid handoverId, string staffUserId, string? notes, bool returnToAgent, CancellationToken ct)
    {
        var request = await db.HumanHandoverRequests.FirstOrDefaultAsync(h => h.Id == handoverId, ct)
                      ?? throw new NotFoundException("Handover", handoverId.ToString());
        request.Status = HandoverStatus.Resolved;
        request.ResolvedAt = DateTime.UtcNow;
        request.AssignedTo ??= staffUserId;
        request.ResolutionNotes = SensitiveDataMasker.Truncate(notes, 1000);

        var conversation = await db.Conversations.FirstAsync(c => c.Id == request.ConversationId, ct);
        conversation.Status = returnToAgent ? ConversationStatus.Active : ConversationStatus.Closed;
        if (returnToAgent)
        {
            var workflow = await db.WorkflowInstances.FirstOrDefaultAsync(w => w.ConversationId == conversation.Id, ct);
            if (workflow is { State: WorkflowState.RequiresHumanIntervention }) workflow.State = WorkflowState.RequiresClarification;
        }
        await db.SaveChangesAsync(ct);
        await audit.LogAsync("handover.resolved", nameof(HumanHandoverRequest), request.Id.ToString(), new { returnToAgent }, ct);
        return request;
    }
}

public sealed class AuditService(IAgentDbContext db, ICurrentUser user, ITenantContext tenant) : IAuditService
{
    public async Task LogAsync(string action, string entityType, string? entityId, object? details, CancellationToken ct)
    {
        db.AuditLogs.Add(new AuditLog
        {
            TenantId = tenant.TenantId,
            UserId = user.IsAuthenticated ? user.UserId : "system",
            Action = action,
            EntityType = entityType,
            EntityId = entityId,
            DetailsJson = details is null ? null : SensitiveDataMasker.Mask(JsonSerializer.Serialize(details, JsonDefaults.Web)),
            CorrelationId = Activity.Current?.TraceId.ToString(),
        });
        await db.SaveChangesAsync(ct);
    }
}
