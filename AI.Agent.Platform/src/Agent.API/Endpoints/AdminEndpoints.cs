using Agent.API.Infrastructure;
using Agent.Application.Abstractions;
using Agent.Application.Contracts;
using Agent.Clinic.Integration;
using Agent.Domain.Entities;
using Agent.Domain.Enums;
using Agent.Domain.Exceptions;
using Agent.Flourish.Integration;
using Agent.Shared.Common;
using Microsoft.EntityFrameworkCore;

namespace Agent.API.Endpoints;

public static class AdminEndpoints
{
    public static void MapAdminEndpoints(this WebApplication app)
    {
        var admin = app.MapGroup("/api/admin").RequireAuthorization(Policies.Admin).RequireRateLimiting("admin").WithTags("Admin");

        admin.MapGet("/dashboard", async (IAgentDbContext db, CancellationToken ct) =>
        {
            var conversations = await db.Conversations.AsNoTracking().GroupBy(c => c.AgentKey)
                .Select(g => new { g.Key, Total = g.Count(), Active = g.Count(c => c.Status == ConversationStatus.Active) }).ToListAsync(ct);
            var transactions = await db.BookingTransactions.AsNoTracking().GroupBy(t => new { t.AgentKey, t.Status })
                .Select(g => new { g.Key.AgentKey, g.Key.Status, Count = g.Count() }).ToListAsync(ct);
            var usage = await db.AgentUsageMetrics.AsNoTracking().GroupBy(u => u.AgentKey)
                .Select(g => new { g.Key, Tokens = g.Sum(u => (long)u.PromptTokens + u.CompletionTokens), Cost = g.Sum(u => u.EstimatedCost) }).ToListAsync(ct);
            var pendingHandovers = await db.HumanHandoverRequests.CountAsync(h => h.Status != HandoverStatus.Resolved, ct);

            var keys = conversations.Select(c => c.Key).Union(transactions.Select(t => t.AgentKey)).Union(usage.Select(u => u.Key)).Distinct();
            var byAgent = keys.Select(k => new AgentStatsDto(k,
                conversations.FirstOrDefault(c => c.Key == k)?.Total ?? 0,
                transactions.Where(t => t.AgentKey == k).Sum(t => t.Count),
                usage.FirstOrDefault(u => u.Key == k)?.Tokens ?? 0,
                usage.FirstOrDefault(u => u.Key == k)?.Cost ?? 0)).ToList();

            return new DashboardDto(conversations.Sum(c => c.Total), conversations.Sum(c => c.Active), transactions.Sum(t => t.Count),
                transactions.Where(t => t.Status is TransactionStatus.Completed or TransactionStatus.PendingPayment).Sum(t => t.Count),
                transactions.Where(t => t.Status is TransactionStatus.Failed or TransactionStatus.Unknown).Sum(t => t.Count),
                pendingHandovers, usage.Sum(u => u.Tokens), usage.Sum(u => u.Cost), byAgent);
        });

        // ---------------- Agents ----------------

        admin.MapGet("/agents", async (IAgentDbContext db, CancellationToken ct) =>
            (await db.AgentConfigurations.AsNoTracking().OrderBy(a => a.Name).ToListAsync(ct)).Select(ToDto));

        admin.MapGet("/agents/{key}", async (string key, IAgentDbContext db, CancellationToken ct) => ToDto(await LoadAgentAsync(db, key, ct)));

        admin.MapPut("/agents/{key}", async (string key, AgentConfigUpdateDto update, IAgentDbContext db, ILLMProviderFactory llm,
            IAgentConfigurationService configs, IAuditService audit, ICurrentUser user, CancellationToken ct) =>
        {
            var agent = await LoadAgentAsync(db, key, ct, tracked: true);
            if (update.Version != agent.ConfigVersion)
                throw new ConflictException($"The configuration was changed by someone else (current version {agent.ConfigVersion}). Reload and re-apply your changes.");
            Validate(update, llm);

            var before = ToDto(agent);
            agent.Name = update.Name.Trim();
            agent.Description = update.Description.Trim();
            agent.Enabled = update.Enabled;
            agent.LlmProvider = update.LlmProvider;
            agent.Model = update.Model.Trim();
            agent.Temperature = update.Temperature;
            agent.MaxIterations = update.MaxIterations;
            agent.MaxTokensPerTurn = update.MaxTokensPerTurn;
            agent.SessionTimeoutMinutes = update.SessionTimeoutMinutes;
            agent.SupportedLanguages = Clean(update.SupportedLanguages);
            agent.BusinessHours = update.BusinessHours.Trim();
            agent.AllowTextConfirmation = update.AllowTextConfirmation;
            agent.EscalationKeywords = Clean(update.EscalationKeywords);
            agent.WelcomeMessage = update.WelcomeMessage.Trim();
            agent.KnowledgeEnabled = update.KnowledgeEnabled;
            agent.RequiredFields = Clean(update.RequiredFields);
            agent.NotifyOnTransaction = update.NotifyOnTransaction;
            agent.DailyMessageLimitPerUser = update.DailyMessageLimitPerUser;
            agent.ConfigVersion++;
            agent.UpdatedAt = DateTime.UtcNow;
            agent.UpdatedBy = user.UserId;
            await db.SaveChangesAsync(ct);
            configs.Invalidate(agent.TenantId, agent.Key);
            await audit.LogAsync("agent.config.updated", nameof(AgentConfiguration), agent.Key, new { before, after = ToDto(agent) }, ct);
            return ToDto(agent);
        });

        admin.MapGet("/agents/{key}/prompts", async (string key, IAgentDbContext db, CancellationToken ct) =>
        {
            var agent = await LoadAgentAsync(db, key, ct);
            return await db.AgentPromptVersions.AsNoTracking().Where(p => p.AgentConfigurationId == agent.Id).OrderByDescending(p => p.VersionNumber)
                .Select(p => new PromptVersionDto(p.Id, p.VersionNumber, p.Content, p.IsActive, p.Notes, p.CreatedAt, p.CreatedBy)).ToListAsync(ct);
        });

        admin.MapPost("/agents/{key}/prompts", async (string key, CreatePromptRequest request, IAgentDbContext db, IAgentConfigurationService configs,
            IAuditService audit, ICurrentUser user, CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(request.Content) || request.Content.Length > 20_000) throw new ValidationException("Prompt content must be 1–20000 characters.");
            var agent = await LoadAgentAsync(db, key, ct);
            var next = (await db.AgentPromptVersions.Where(p => p.AgentConfigurationId == agent.Id).MaxAsync(p => (int?)p.VersionNumber, ct) ?? 0) + 1;
            var prompt = new AgentPromptVersion
            {
                TenantId = agent.TenantId, AgentConfigurationId = agent.Id, VersionNumber = next, Content = request.Content.Trim(),
                Notes = request.Notes?.Trim(), CreatedBy = user.UserId,
            };
            db.AgentPromptVersions.Add(prompt);
            if (request.Activate) await ActivateAsync(db, agent.Id, prompt, ct);
            await db.SaveChangesAsync(ct);
            configs.Invalidate(agent.TenantId, agent.Key);
            await audit.LogAsync("agent.prompt.created", nameof(AgentPromptVersion), prompt.Id.ToString(), new { key, version = next, request.Activate }, ct);
            return new PromptVersionDto(prompt.Id, prompt.VersionNumber, prompt.Content, prompt.IsActive, prompt.Notes, prompt.CreatedAt, prompt.CreatedBy);
        });

        admin.MapPost("/agents/{key}/prompts/{id:guid}/activate", async (string key, Guid id, IAgentDbContext db, IAgentConfigurationService configs,
            IAuditService audit, CancellationToken ct) =>
        {
            var agent = await LoadAgentAsync(db, key, ct);
            var prompt = await db.AgentPromptVersions.FirstOrDefaultAsync(p => p.Id == id && p.AgentConfigurationId == agent.Id, ct)
                         ?? throw new NotFoundException("Prompt", id.ToString());
            await ActivateAsync(db, agent.Id, prompt, ct);
            await db.SaveChangesAsync(ct);
            configs.Invalidate(agent.TenantId, agent.Key);
            await audit.LogAsync("agent.prompt.activated", nameof(AgentPromptVersion), prompt.Id.ToString(), new { key, prompt.VersionNumber }, ct);
            return new PromptVersionDto(prompt.Id, prompt.VersionNumber, prompt.Content, prompt.IsActive, prompt.Notes, prompt.CreatedAt, prompt.CreatedBy);
        });

        admin.MapGet("/agents/{key}/tools", async (string key, IAgentDbContext db, IToolRegistry registry, CancellationToken ct) =>
        {
            var agent = await LoadAgentAsync(db, key, ct);
            var rows = await db.AgentTools.AsNoTracking().Include(t => t.Permissions).Where(t => t.AgentConfigurationId == agent.Id).ToListAsync(ct);
            return registry.GetTools(agent.AgentType).Select(tool =>
            {
                var row = rows.FirstOrDefault(r => r.Name == tool.Name);
                return new ToolConfigDto(tool.Name, tool.Description, tool.Risk.ToString(), row?.Enabled ?? false, tool.Policy.RequiresVerifiedIdentity,
                    tool.Risk == ToolRiskLevel.Commit, row?.Permissions.Select(p => p.Role).ToList() ?? []);
            });
        });

        admin.MapPut("/agents/{key}/tools/{toolName}", async (string key, string toolName, UpdateToolRequest request, IAgentDbContext db,
            IToolRegistry registry, IAgentConfigurationService configs, IAuditService audit, CancellationToken ct) =>
        {
            var agent = await LoadAgentAsync(db, key, ct);
            var tool = registry.Find(agent.AgentType, toolName) ?? throw new NotFoundException("Tool", toolName);
            var roles = request.AllowedRoles.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            if (roles.Any(r => !Roles.All.Contains(r))) throw new ValidationException($"Roles must be among {string.Join(", ", Roles.All)}.");

            var row = await db.AgentTools.Include(t => t.Permissions).FirstOrDefaultAsync(t => t.AgentConfigurationId == agent.Id && t.Name == toolName, ct);
            if (row is null)
            {
                row = new AgentTool { TenantId = agent.TenantId, AgentConfigurationId = agent.Id, Name = toolName };
                db.AgentTools.Add(row);
            }
            row.Enabled = request.Enabled;
            row.UpdatedAt = DateTime.UtcNow;
            db.AgentToolPermissions.RemoveRange(row.Permissions);
            row.Permissions.Clear();
            foreach (var role in roles)
            {
                var permission = new AgentToolPermission { TenantId = agent.TenantId, AgentToolId = row.Id, Role = Roles.All.First(r => r.Equals(role, StringComparison.OrdinalIgnoreCase)) };
                row.Permissions.Add(permission);
                db.AgentToolPermissions.Add(permission);
            }
            await db.SaveChangesAsync(ct);
            configs.Invalidate(agent.TenantId, agent.Key);
            await audit.LogAsync("agent.tool.updated", nameof(AgentTool), $"{key}/{toolName}", new { request.Enabled, roles }, ct);
            return new ToolConfigDto(tool.Name, tool.Description, tool.Risk.ToString(), row.Enabled, tool.Policy.RequiresVerifiedIdentity,
                tool.Risk == ToolRiskLevel.Commit, [.. row.Permissions.Select(p => p.Role)]);
        });

        // ---------------- Monitoring ----------------

        admin.MapGet("/conversations", async (string? agentKey, string? status, int? page, int? pageSize, IAgentDbContext db, CancellationToken ct) =>
        {
            var size = Math.Clamp(pageSize ?? 20, 1, 100);
            var query = db.Conversations.AsNoTracking();
            if (!string.IsNullOrWhiteSpace(agentKey)) query = query.Where(c => c.AgentKey == agentKey);
            if (Enum.TryParse<ConversationStatus>(status, true, out var s)) query = query.Where(c => c.Status == s);
            var total = await query.CountAsync(ct);
            var items = await query.OrderByDescending(c => c.LastActivityAt).Skip((Math.Max(page ?? 1, 1) - 1) * size).Take(size).ToListAsync(ct);
            var ids = items.Select(c => c.Id).ToList();
            var states = await db.WorkflowInstances.AsNoTracking().Where(w => ids.Contains(w.ConversationId)).ToDictionaryAsync(w => w.ConversationId, w => w.State, ct);
            return new PagedResult<AdminConversationDto>([.. items.Select(c => new AdminConversationDto(c.Id, c.AgentKey, c.UserId, c.Status.ToString(),
                states.GetValueOrDefault(c.Id).ToString(), c.MessageCount, c.CreatedAt, c.LastActivityAt))], total);
        });

        admin.MapGet("/conversations/{id:guid}", async (Guid id, IAgentDbContext db, CancellationToken ct) =>
        {
            var c = await db.Conversations.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id, ct) ?? throw new NotFoundException("Conversation", id.ToString());
            var workflow = await db.WorkflowInstances.AsNoTracking().FirstOrDefaultAsync(w => w.ConversationId == id, ct);
            var messages = await ChatEndpoints.LoadVisibleMessagesAsync(db, id, ct);
            var tools = await db.ToolExecutionLogs.AsNoTracking().Where(t => t.ConversationId == id).OrderBy(t => t.CreatedAt)
                .Select(t => new ToolExecutionDto(t.ToolName, t.Status.ToString(), t.DurationMs, t.CreatedAt, t.ErrorCode, t.ArgumentsMasked)).ToListAsync(ct);
            var data = System.Text.Json.JsonSerializer.Deserialize<Dictionary<string, string>>(workflow?.CollectedDataJson ?? "{}") ?? [];
            var masked = data.ToDictionary(kv => kv.Key, kv => Shared.Security.SensitiveDataMasker.IsSensitiveKey(kv.Key) ? "***" : kv.Value);
            return new AdminConversationDetailDto(c.Id, c.AgentKey, c.UserId, c.Status.ToString(), (workflow?.State ?? WorkflowState.Initialized).ToString(),
                c.IsDemo, masked, messages, tools);
        });

        admin.MapDelete("/conversations/{id:guid}", async (Guid id, Agent.Application.Services.IConversationDeletionService deletion, CancellationToken ct) =>
            await deletion.DeleteAsync(id, asAdmin: true, ct));

        admin.MapGet("/transactions", async (string? status, IAgentDbContext db, CancellationToken ct) =>
        {
            var query = db.BookingTransactions.AsNoTracking();
            if (Enum.TryParse<TransactionStatus>(status, true, out var s)) query = query.Where(t => t.Status == s);
            return await query.OrderByDescending(t => t.CreatedAt).Take(200)
                .Select(t => new TransactionDto(t.Id, t.ExternalReference, t.AgentKey, t.Kind.ToString(), t.Status.ToString(), t.IsDemo, t.Amount, t.Currency,
                    t.CreatedAt, t.ConversationId, t.ErrorMessage)).ToListAsync(ct);
        });

        admin.MapGet("/handovers", async (string? status, IAgentDbContext db, CancellationToken ct) =>
        {
            var query = db.HumanHandoverRequests.AsNoTracking();
            if (Enum.TryParse<HandoverStatus>(status, true, out var s)) query = query.Where(h => h.Status == s);
            var rows = await query.OrderByDescending(h => h.Priority).ThenByDescending(h => h.CreatedAt).Take(200).ToListAsync(ct);
            return rows.Select(ToDto);
        });

        admin.MapPost("/handovers/{id:guid}/assign", async (Guid id, IHumanHandoverService handovers, ICurrentUser user, CancellationToken ct) =>
            ToDto(await handovers.AssignAsync(id, user.UserId, ct)));

        admin.MapPost("/handovers/{id:guid}/resolve", async (Guid id, ResolveHandoverRequest request, IHumanHandoverService handovers, ICurrentUser user, CancellationToken ct) =>
            ToDto(await handovers.ResolveAsync(id, user.UserId, request.Notes, request.ReturnToAgent, ct)));

        admin.MapGet("/usage", async (int? days, IAgentDbContext db, CancellationToken ct) =>
        {
            var since = DateTime.UtcNow.Date.AddDays(-Math.Clamp(days ?? 30, 1, 365));
            var rows = await db.AgentUsageMetrics.AsNoTracking().Where(u => u.CreatedAt >= since)
                .Select(u => new { u.CreatedAt, u.AgentKey, u.Requests, u.PromptTokens, u.CompletionTokens, u.EstimatedCost }).ToListAsync(ct);
            return rows.GroupBy(r => new { Date = DateOnly.FromDateTime(r.CreatedAt), r.AgentKey }).OrderBy(g => g.Key.Date)
                .Select(g => new UsageRowDto(g.Key.Date, g.Key.AgentKey, g.Sum(r => r.Requests), g.Sum(r => r.PromptTokens), g.Sum(r => r.CompletionTokens), g.Sum(r => r.EstimatedCost)));
        });

        admin.MapGet("/audit-logs", async (int? page, int? pageSize, IAgentDbContext db, CancellationToken ct) =>
        {
            var size = Math.Clamp(pageSize ?? 50, 1, 200);
            var total = await db.AuditLogs.CountAsync(ct);
            var items = await db.AuditLogs.AsNoTracking().OrderByDescending(a => a.CreatedAt).Skip((Math.Max(page ?? 1, 1) - 1) * size).Take(size)
                .Select(a => new AuditLogDto(a.Id, a.Action, a.EntityType, a.EntityId, a.UserId, a.CreatedAt, a.DetailsJson)).ToListAsync(ct);
            return new PagedResult<AuditLogDto>(items, total);
        });

        admin.MapGet("/integrations", (IClinicApiClient clinic, IFlourishApiClient flourish) => new[]
        {
            new IntegrationDto("clinic", "Clinic practice management system", clinic.IsMock ? "Mock" : "Live", clinic.BaseUrl, true),
            new IntegrationDto("flourish", "Flourish commerce system", flourish.IsMock ? "Mock" : "Live", flourish.BaseUrl, true),
        });

        admin.MapGet("/llm-providers", (ILLMProviderFactory llm) => llm.List());

        // ---------------- Knowledge ----------------

        admin.MapGet("/knowledge", async (string? agentKey, IAgentDbContext db, CancellationToken ct) =>
        {
            var query = db.KnowledgeDocuments.AsNoTracking().Where(d => !d.IsDeleted);
            if (!string.IsNullOrWhiteSpace(agentKey)) query = query.Where(d => d.AgentKey == agentKey);
            return await query.OrderByDescending(d => d.CreatedAt)
                .Select(d => new KnowledgeDocumentDto(d.Id, d.AgentKey, d.Title, d.FileName, d.Version, d.Status.ToString(),
                    db.KnowledgeChunks.Count(c => c.DocumentId == d.Id), d.CreatedAt, d.Error)).ToListAsync(ct);
        });

        admin.MapPost("/knowledge", async (HttpRequest request, IKnowledgeService knowledge, CancellationToken ct) =>
        {
            if (!request.HasFormContentType) throw new ValidationException("Use multipart/form-data.");
            var form = await request.ReadFormAsync(ct);
            var file = form.Files["file"] ?? throw new ValidationException("A file is required.");
            if (file.Length is 0 or > 10 * 1024 * 1024) throw new ValidationException("File must be between 1 byte and 10 MB.");
            var agentKey = form["agentKey"].ToString();
            var title = form["title"].ToString();
            if (string.IsNullOrWhiteSpace(agentKey) || string.IsNullOrWhiteSpace(title) || title.Length > 300) throw new ValidationException("agentKey and title (≤300 chars) are required.");
            await using var stream = file.OpenReadStream();
            var doc = await knowledge.IngestAsync(agentKey, title.Trim(), file.FileName, file.ContentType, stream, ct);
            return new KnowledgeDocumentDto(doc.Id, doc.AgentKey, doc.Title, doc.FileName, doc.Version, doc.Status.ToString(), 0, doc.CreatedAt, doc.Error);
        }).DisableAntiforgery();

        admin.MapPost("/knowledge/{id:guid}/reindex", async (Guid id, IKnowledgeService knowledge, CancellationToken ct) =>
        {
            var doc = await knowledge.ReindexAsync(id, ct);
            return new KnowledgeDocumentDto(doc.Id, doc.AgentKey, doc.Title, doc.FileName, doc.Version, doc.Status.ToString(), 0, doc.CreatedAt, doc.Error);
        });

        admin.MapDelete("/knowledge/{id:guid}", async (Guid id, IKnowledgeService knowledge, CancellationToken ct) =>
        {
            await knowledge.DeleteAsync(id, ct);
            return Results.NoContent();
        });
    }

    private static async Task<AgentConfiguration> LoadAgentAsync(IAgentDbContext db, string key, CancellationToken ct, bool tracked = false)
    {
        var query = tracked ? db.AgentConfigurations : db.AgentConfigurations.AsNoTracking();
        return await query.FirstOrDefaultAsync(a => a.Key == key, ct) ?? throw new NotFoundException("Agent", key);
    }

    private static async Task ActivateAsync(IAgentDbContext db, Guid agentId, AgentPromptVersion prompt, CancellationToken ct)
    {
        var active = await db.AgentPromptVersions.Where(p => p.AgentConfigurationId == agentId && p.IsActive && p.Id != prompt.Id).ToListAsync(ct);
        foreach (var p in active) p.IsActive = false;
        prompt.IsActive = true;
    }

    private static void Validate(AgentConfigUpdateDto u, ILLMProviderFactory llm)
    {
        var errors = new List<string>();
        if (string.IsNullOrWhiteSpace(u.Name) || u.Name.Length > 200) errors.Add("Name is required (≤200 chars).");
        if (!llm.List().Any(p => p.Name.Equals(u.LlmProvider, StringComparison.OrdinalIgnoreCase))) errors.Add($"Unknown LLM provider '{u.LlmProvider}'.");
        if (u.Model.Length > 128) errors.Add("Model name too long.");
        if (u.Temperature is < 0 or > 2) errors.Add("Temperature must be 0–2.");
        if (u.MaxIterations is < 1 or > 20) errors.Add("Max iterations must be 1–20.");
        if (u.MaxTokensPerTurn is < 1000 or > 200_000) errors.Add("Max tokens per turn must be 1,000–200,000.");
        if (u.SessionTimeoutMinutes is < 5 or > 1440) errors.Add("Session timeout must be 5–1440 minutes.");
        if (u.DailyMessageLimitPerUser is < 0 or > 10_000) errors.Add("Daily limit must be 0–10,000 (0 = unlimited).");
        if (u.WelcomeMessage.Length > 2000) errors.Add("Welcome message ≤2000 chars.");
        if (u.EscalationKeywords.Count > 50 || u.EscalationKeywords.Any(k => k.Length > 100)) errors.Add("Too many or too long escalation keywords.");
        if (errors.Count > 0) throw new ValidationException(string.Join(" ", errors));
    }

    private static List<string> Clean(IEnumerable<string> values) =>
        [.. values.Select(v => v.Trim()).Where(v => v.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase)];

    private static AgentConfigDto ToDto(AgentConfiguration a) => new(a.Key, a.Name, a.Description, a.AgentType, a.Enabled, a.LlmProvider, a.Model,
        a.Temperature, a.MaxIterations, a.MaxTokensPerTurn, a.SessionTimeoutMinutes, a.SupportedLanguages, a.BusinessHours, a.AllowTextConfirmation,
        a.EscalationKeywords, a.WelcomeMessage, a.KnowledgeEnabled, a.RequiredFields, a.IntegrationMode.ToString(), a.NotifyOnTransaction,
        a.DailyMessageLimitPerUser, a.ConfigVersion, a.UpdatedAt);

    private static HandoverDto ToDto(HumanHandoverRequest h) => new(h.Id, h.ConversationId, h.AgentKey, h.Reason, h.Status.ToString(),
        h.Priority.ToString(), h.CreatedAt, h.AssignedTo, h.ResolutionNotes);
}
