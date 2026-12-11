using System.Diagnostics;
using Agent.Application.Abstractions;
using Agent.Application.Contracts;
using Agent.Domain.Entities;
using Agent.Domain.Enums;
using Agent.Domain.Exceptions;
using Agent.Shared.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Agent.Application.Orchestration;

/// <summary>
/// Generic agent engine. Flow per turn:
/// auth/tenant (API) → conversation + workflow load → guards → pending-confirmation handling →
/// LLM tool selection loop (bounded iterations, tokens, time) → policy-enforced tool execution →
/// response guard → persistence + usage metrics.
/// Agent-specific behaviour lives entirely in agent modules (tools, prompts, guards).
/// </summary>
public sealed class AgentOrchestrator(
    IAgentConfigurationService configurations,
    IAgentRegistry agents,
    IConversationService conversations,
    IWorkflowEngine workflows,
    ISessionStateService sessions,
    IToolExecutor executor,
    IConfirmationService confirmations,
    IHumanHandoverService handovers,
    ITransactionService transactions,
    ILLMProviderFactory llm,
    IEnumerable<IConversationGuard> guards,
    IAgentDbContext db,
    ICurrentUser user,
    PromptBuilder prompts,
    IOptions<OrchestratorOptions> options,
    ILogger<AgentOrchestrator> logger) : IAgentOrchestrator
{
    private static readonly ActivitySource Activity = new(PlatformConstants.ActivitySourceName);
    private readonly OrchestratorOptions _options = options.Value;

    private const string FallbackReply =
        "I'm sorry, I couldn't complete that just now. Could you rephrase, or would you like me to connect you with a member of our team?";

    public async Task<StartConversationResponse> StartConversationAsync(string agentKey, string channel, CancellationToken ct)
    {
        var agent = await configurations.GetEnabledAsync(agentKey, ct);
        var isDemo = IsDemo(agent);
        var conversation = await conversations.StartAsync(agent, user.UserId, channel, isDemo, ct);
        var welcome = string.IsNullOrWhiteSpace(agent.WelcomeMessage) ? agents.Find(agent.AgentType)!.DefaultWelcomeMessage : agent.WelcomeMessage;
        await conversations.AppendAsync(conversation, MessageRole.Assistant, welcome, ct);
        var sessionId = await db.ConversationSessions.Where(s => s.ConversationId == conversation.Id).Select(s => s.Id).FirstAsync(ct);
        await sessions.TouchAsync(conversation.Id, user.UserId, TimeSpan.FromMinutes(agent.SessionTimeoutMinutes), ct);
        return new StartConversationResponse(conversation.Id, sessionId, welcome, isDemo);
    }

    public async Task<ChatResponse> HandleMessageAsync(string agentKey, Guid conversationId, string message, IChatEventSink? sink, CancellationToken ct)
    {
        message = (message ?? string.Empty).Trim();
        if (message.Length == 0) throw new ValidationException("Message must not be empty.");
        if (message.Length > _options.MaxMessageLength) throw new ValidationException($"Message must be at most {_options.MaxMessageLength} characters.");

        using var activity = Activity.StartActivity("agent.turn");
        activity?.SetTag("agent.key", agentKey);

        var agent = await configurations.GetEnabledAsync(agentKey, ct);
        var conversation = await LoadOwnedConversationAsync(conversationId, agent, ct);

        await using var turnLock = await sessions.TryAcquireTurnLockAsync(conversation.Id, TimeSpan.FromSeconds(_options.TurnLockSeconds), ct)
                                   ?? throw new ConflictException("Your previous message is still being processed. Please wait a moment.");

        var count = await sessions.IncrementDailyCounterAsync(conversation.TenantId, user.UserId, agent.Key, ct);
        if (agent.DailyMessageLimitPerUser > 0 && count > agent.DailyMessageLimitPerUser)
            throw new DomainException("usage_limit_exceeded", "Daily message limit reached. Please try again tomorrow or contact us directly.");

        var workflow = await workflows.LoadAsync(conversation, ct);
        var context = CreateToolContext(agent, workflow);
        await conversations.AppendAsync(conversation, MessageRole.User, message, ct);
        TouchConversation(conversation, agent);

        // Human has taken over: the AI stays silent apart from an acknowledgement.
        if (conversation.Status == ConversationStatus.HandedOver)
            return await FinishAsync(conversation, context, "Thanks — your message has been passed to our team. A team member will reply here shortly.", [], LlmUsage.Zero, null, ct);

        var systemNotes = new List<string>();
        await ReconcileIfUnknownAsync(context, systemNotes, ct);

        // Input guardrails (emergency, escalation, prompt injection…).
        foreach (var guard in guards.Where(g => g.AgentType == "*" || g.AgentType == agent.AgentType).OrderBy(g => g.Order))
        {
            var result = await guard.CheckAsync(new GuardContext(agent, workflow, message, conversation.TenantId, user.UserId), ct);
            if (result.SystemNote is not null) systemNotes.Add(result.SystemNote);
            if (result.RequestHandover)
            {
                await confirmations.SupersedePendingAsync(workflow, ct);
                await handovers.RequestAsync(workflow, result.HandoverReason ?? "Guardrail escalation", result.HandoverPriority, ct);
            }
            if (result.ShortCircuitMessage is not null)
                return await FinishAsync(conversation, context, result.ShortCircuitMessage, result.Blocks, LlmUsage.Zero, null, ct);
        }

        // Explicit yes/no to a pending confirmation is handled deterministically by the platform.
        var pending = await confirmations.GetPendingAsync(workflow, ct);
        if (pending is not null && agent.AllowTextConfirmation)
        {
            // A typed "yes" only counts as the immediate reply to the summary. If the user said anything else since the
            // summary was shown, "yes" may refer to something else – the LLM must clarify (the Confirm button stays valid).
            var userMessagesSinceSummary = await db.ConversationMessages.CountAsync(
                m => m.ConversationId == conversation.Id && m.Role == MessageRole.User && m.CreatedAt > pending.CreatedAt, ct);
            var isImmediateReply = userMessagesSinceSummary <= 1; // the current message is already stored
            if (ConfirmationDetector.IsAffirmative(message) && isImmediateReply)
                return await ExecuteConfirmationAsync(conversation, context, pending, "text", sink, ct);
            if (ConfirmationDetector.IsAffirmative(message))
                systemNotes.Add($"The user replied with a short yes, but the conversation moved on after the pending summary ({pending.Summary}). Nothing has been executed. Ask the user to clarify which action they mean; if they want the pending one, ask them to press Confirm on the summary card or prepare it again.");
            if (ConfirmationDetector.IsNegative(message))
            {
                await confirmations.RejectAsync(workflow, pending.Id, user.UserId, "text", ct);
                systemNotes.Add("The user declined the pending summary. Nothing was booked. Ask what they would like to change.");
                pending = null;
            }
        }
        else if (pending is null && workflow.PendingConfirmationId is not null)
        {
            workflow.SetPendingConfirmation(null);
            if (workflow.State == WorkflowState.AwaitingConfirmation) workflow.TransitionTo(WorkflowState.RequiresClarification);
            systemNotes.Add("The previous summary expired or was replaced. Prepare a fresh summary before the user can confirm.");
        }

        return await RunAgentLoopAsync(conversation, agent, context, pending, systemNotes, sink, ct);
    }

    public async Task<ChatResponse> HandleConfirmationAsync(Guid conversationId, Guid confirmationId, bool confirm, IChatEventSink? sink, CancellationToken ct)
    {
        var conversation = await conversations.GetForUserAsync(conversationId, ct);
        var agent = await configurations.GetEnabledAsync(conversation.AgentKey, ct);
        conversation = await LoadOwnedConversationAsync(conversationId, agent, ct);

        await using var turnLock = await sessions.TryAcquireTurnLockAsync(conversation.Id, TimeSpan.FromSeconds(_options.TurnLockSeconds), ct)
                                   ?? throw new ConflictException("Your previous request is still being processed. Please wait a moment.");

        var workflow = await workflows.LoadAsync(conversation, ct);
        var context = CreateToolContext(agent, workflow);
        await conversations.AppendAsync(conversation, MessageRole.User, confirm ? "Confirm" : "Cancel", ct);
        TouchConversation(conversation, agent);

        if (!confirm)
        {
            await confirmations.RejectAsync(workflow, confirmationId, user.UserId, "ui", ct);
            return await FinishAsync(conversation, context, "No problem — nothing has been booked. What would you like to change?", [], LlmUsage.Zero, null, ct);
        }

        var record = await db.ConfirmationRecords.FirstOrDefaultAsync(c => c.Id == confirmationId && c.ConversationId == conversation.Id, ct)
                     ?? throw new NotFoundException("Confirmation", confirmationId.ToString());
        return await ExecuteConfirmationAsync(conversation, context, record, "ui", sink, ct);
    }

    // ---------------------------------------------------------------------------------------------

    private async Task<ChatResponse> RunAgentLoopAsync(Conversation conversation, AgentConfiguration agent, ToolContext context,
        ConfirmationRecord? pending, List<string> systemNotes, IChatEventSink? sink, CancellationToken ct)
    {
        var workflow = context.Workflow;
        var agentPrompt = await configurations.GetActivePromptAsync(agent, ct);
        var tools = await executor.GetAvailableToolsAsync(context, ct);
        var history = await conversations.GetHistoryAsync(conversation.Id, _options.HistoryMessages, ct);

        var systemPrompt = prompts.Build(agent, agentPrompt, workflow, workflows.GetMissingFields(agent, workflow), pending, systemNotes, context.IsDemo);
        var messages = new List<LlmMessage>(history.Count + 8) { new(LlmRoles.System, systemPrompt) };
        messages.AddRange(history);

        var blocks = new List<UiBlock>();
        var usage = LlmUsage.Zero;
        string? finalText = null;
        LlmCallInfo? lastCall = null;
        var sw = Stopwatch.StartNew();

        var maxIterations = Math.Max(1, agent.MaxIterations);
        for (var iteration = 0; iteration < maxIterations; iteration++)
        {
            // The last allowed step offers no tools, so the model must answer the user in text.
            var stepTools = iteration == maxIterations - 1 && maxIterations > 1 ? [] : tools;
            LlmResponse response;
            try
            {
                (response, lastCall) = await CallLlmAsync(agent, messages, stepTools, sink, ct);
            }
            catch (LlmNotConfiguredException)
            {
                finalText = "The AI model is not configured yet. An administrator needs to add an LLM API key (see README → 'Free LLM keys').";
                break;
            }
            catch (LlmProviderException ex)
            {
                logger.LogError(ex, "LLM provider {Provider} failed", ex.Provider);
                finalText = BusyFallback(workflow, blocks);
                break;
            }

            usage = usage.Add(response.Usage);
            if (response.ToolCalls.Count == 0)
            {
                finalText = response.Content;
                break;
            }
            if (usage.Total > agent.MaxTokensPerTurn)
            {
                logger.LogWarning("Token budget exceeded for conversation {ConversationId}", conversation.Id);
                finalText = BusyFallback(workflow, blocks);
                break;
            }

            var calls = response.ToolCalls.Take(_options.MaxToolCallsPerIteration).ToList();
            await conversations.AppendAsync(conversation, MessageRole.Assistant, response.Content ?? string.Empty, ct, toolCalls: calls, usage: response.Usage);
            messages.Add(new LlmMessage(LlmRoles.Assistant, response.Content, calls));

            foreach (var call in calls)
            {
                if (sink is not null) await sink.StatusAsync(StatusText(call.Name));
                var outcome = await executor.ExecuteAsync(context, call, ct);
                blocks.AddRange(outcome.Result.Blocks);
                var toolContent = PromptBuilder.SerializeToolResult(outcome);
                await conversations.AppendAsync(conversation, MessageRole.Tool, toolContent, ct, toolCallId: call.Id, toolName: call.Name);
                messages.Add(new LlmMessage(LlmRoles.Tool, toolContent, ToolCallId: call.Id, Name: call.Name));
            }
            await workflows.SaveAsync(workflow, ct);
        }

        sw.Stop();
        if (string.IsNullOrWhiteSpace(finalText)) finalText = blocks.Count > 0 ? BusyFallback(workflow, blocks) : FallbackReply;
        finalText = await GuardOutputAsync(conversation.Id, finalText, ct);
        return await FinishAsync(conversation, context, finalText, blocks, usage, lastCall is null ? null : lastCall with { LatencyMs = sw.ElapsedMilliseconds }, ct);
    }

    private async Task<ChatResponse> ExecuteConfirmationAsync(Conversation conversation, ToolContext context, ConfirmationRecord record,
        string channel, IChatEventSink? sink, CancellationToken ct)
    {
        var accepted = await confirmations.AcceptAsync(context.Workflow, record.Id, user.UserId, channel, ct);

        if (accepted.Status == ConfirmationStatus.Executed)
        {
            // Duplicate click / resubmission: return the stored outcome instead of executing again.
            var existing = await db.BookingTransactions.AsNoTracking().FirstOrDefaultAsync(t => t.ConfirmationRecordId == accepted.Id, ct);
            var text = existing is null
                ? "This request was already processed."
                : existing.Status is TransactionStatus.Completed or TransactionStatus.PendingPayment
                    ? $"This was already completed. Reference: {existing.ExternalReference}."
                    : $"This request was already processed with status {existing.Status}.";
            return await FinishAsync(conversation, context, text, [], LlmUsage.Zero, null, ct);
        }

        if (sink is not null) await sink.StatusAsync("Finalising your request…");
        context.AcceptedConfirmation = accepted;
        var call = new LlmToolCall($"platform-confirm-{accepted.Id:N}", accepted.CommitToolName, accepted.PayloadJson);
        var outcome = await executor.ExecuteAsync(context, call, ct);
        context.AcceptedConfirmation = null;

        // Keep the transcript coherent for future LLM turns.
        await conversations.AppendAsync(conversation, MessageRole.Assistant, string.Empty, ct, toolCalls: [call]);
        await conversations.AppendAsync(conversation, MessageRole.Tool, PromptBuilder.SerializeToolResult(outcome), ct, toolCallId: call.Id, toolName: call.Name);

        var message = outcome.Result.UserMessage
                      ?? (outcome.Result.Success ? "Your request has been completed." : outcome.Result.ErrorMessage ?? FallbackReply);
        return await FinishAsync(conversation, context, message, outcome.Result.Blocks, LlmUsage.Zero, null, ct);
    }

    private async Task<(LlmResponse Response, LlmCallInfo Info)> CallLlmAsync(AgentConfiguration agent, List<LlmMessage> messages,
        IReadOnlyList<LlmToolDefinition> tools, IChatEventSink? sink, CancellationToken ct)
    {
        var primary = llm.Get(agent.LlmProvider);
        var candidates = new List<ILLMProvider> { primary };
        candidates.AddRange(llm.GetFallbacks(primary.Name));
        candidates = [.. candidates.Where(p => p.IsConfigured).DistinctBy(p => p.Name)];
        if (candidates.Count == 0) throw new LlmNotConfiguredException();

        LlmProviderException? last = null;
        foreach (var provider in candidates)
        {
            var model = provider == primary && !string.IsNullOrWhiteSpace(agent.Model) ? agent.Model : provider.DefaultModel;
            var request = new LlmRequest(model, messages, tools, agent.Temperature);
            try
            {
                var response = sink is null
                    ? await provider.CompleteAsync(request, ct)
                    : await provider.StreamAsync(request, sink.DeltaAsync, ct);
                return (response, new LlmCallInfo(provider.Name, model, provider.EstimateCost(response.Usage), 0));
            }
            catch (LlmProviderException ex) when (ex.IsTransient)
            {
                logger.LogWarning("Provider {Provider} failed transiently ({Message}); trying fallback", provider.Name, ex.Message);
                last = ex;
            }
        }
        throw last ?? new LlmProviderException("none", "No provider available", false);
    }

    private async Task<ChatResponse> FinishAsync(Conversation conversation, ToolContext context, string text, IReadOnlyList<UiBlock> blocks,
        LlmUsage usage, LlmCallInfo? call, CancellationToken ct)
    {
        await workflows.SaveAsync(context.Workflow, ct);
        var message = await conversations.AppendAsync(conversation, MessageRole.Assistant, text, ct, blocks: blocks, usage: usage);

        if (call is not null)
        {
            db.AgentUsageMetrics.Add(new AgentUsageMetric
            {
                TenantId = conversation.TenantId,
                ConversationId = conversation.Id,
                AgentKey = conversation.AgentKey,
                Provider = call.Provider,
                Model = call.Model,
                Requests = 1,
                PromptTokens = usage.PromptTokens,
                CompletionTokens = usage.CompletionTokens,
                EstimatedCost = llm.Get(call.Provider).EstimateCost(usage),
                LatencyMs = call.LatencyMs,
            });
        }
        await db.SaveChangesAsync(ct);
        await sessions.TouchAsync(conversation.Id, conversation.UserId, TimeSpan.FromMinutes(context.Agent.SessionTimeoutMinutes), ct);

        return new ChatResponse(conversation.Id, message.Id, text, context.Workflow.State.ToString(), blocks, context.IsDemo,
            conversation.Status == ConversationStatus.HandedOver, new UsageDto(usage.PromptTokens, usage.CompletionTokens));
    }

    private async Task<Conversation> LoadOwnedConversationAsync(Guid conversationId, AgentConfiguration agent, CancellationToken ct)
    {
        var conversation = await conversations.GetForUserAsync(conversationId, ct);
        if (conversation.UserId != user.UserId) throw new ForbiddenException("Only the conversation owner can send messages.");
        if (!string.Equals(conversation.AgentKey, agent.Key, StringComparison.OrdinalIgnoreCase))
            throw new ValidationException("Conversation belongs to a different agent.");

        if (conversation.Status is ConversationStatus.Expired or ConversationStatus.Closed || conversation.ExpiresAt < DateTime.UtcNow)
        {
            if (conversation.Status == ConversationStatus.Active)
            {
                conversation.Status = ConversationStatus.Expired;
                var instance = await db.WorkflowInstances.FirstOrDefaultAsync(w => w.ConversationId == conversation.Id, ct);
                if (instance is not null && instance.State is not (WorkflowState.TransactionExecuting or WorkflowState.TransactionStatusUnknown))
                    instance.State = WorkflowState.Expired;
                await db.SaveChangesAsync(ct);
            }
            throw new ConflictException("This conversation has ended or expired. Please start a new conversation.");
        }
        return conversation;
    }

    private async Task ReconcileIfUnknownAsync(ToolContext context, List<string> notes, CancellationToken ct)
    {
        if (context.Workflow.State != WorkflowState.TransactionStatusUnknown) return;
        var tx = await db.BookingTransactions.AsNoTracking()
            .Where(t => t.ConversationId == context.ConversationId && t.Status == TransactionStatus.Unknown)
            .OrderByDescending(t => t.CreatedAt).FirstOrDefaultAsync(ct);
        if (tx is null) return;
        var result = await transactions.ReconcileAsync(tx, ct);
        switch (result?.Status)
        {
            case TransactionStatus.Completed:
                context.Workflow.TransitionTo(WorkflowState.TransactionCompleted);
                context.Workflow.SetTransactionReference(result.ExternalReference!);
                notes.Add($"The previously unconfirmed transaction has now been verified as completed with reference {result.ExternalReference}. Tell the user.");
                break;
            case TransactionStatus.PendingPayment:
                context.Workflow.TransitionTo(WorkflowState.PendingPayment);
                context.Workflow.SetTransactionReference(result.ExternalReference!);
                notes.Add($"The previous order {result.ExternalReference} is created and awaiting payment.");
                break;
            case TransactionStatus.Failed:
                context.Workflow.TransitionTo(WorkflowState.Failed);
                notes.Add("The previous transaction was verified as NOT completed. Tell the user and offer to try again.");
                break;
            default:
                notes.Add("The previous transaction status is still being verified. Tell the user not to book again and that the team will follow up.");
                break;
        }
    }

    private async Task<string> GuardOutputAsync(Guid conversationId, string text, CancellationToken ct)
    {
        var references = await db.BookingTransactions.AsNoTracking()
            .Where(t => t.ConversationId == conversationId && t.ExternalReference != null)
            .Select(t => t.ExternalReference!).ToListAsync(ct);
        var workflowRefs = await db.WorkflowInstances.AsNoTracking()
            .Where(w => w.ConversationId == conversationId && w.LastTransactionReference != null)
            .Select(w => w.LastTransactionReference!).ToListAsync(ct);
        var toolRefs = await db.ConversationMessages.AsNoTracking()
            .Where(m => m.ConversationId == conversationId && (m.Role == MessageRole.Tool || m.Role == MessageRole.User))
            .Select(m => m.Content).ToListAsync(ct);

        var known = new HashSet<string>(references.Concat(workflowRefs), StringComparer.Ordinal);
        // References from authoritative tool results, or typed by the user themselves, are allowed (only invented ones are removed).
        foreach (var content in toolRefs)
            foreach (var reference in ResponseGuard.ExtractReferences(content)) known.Add(reference);

        return ResponseGuard.RemoveUnverifiedReferences(text, known);
    }

    /// <summary>Deterministic reply when the LLM is unavailable after tools already produced results this turn.</summary>
    private static string BusyFallback(WorkflowContext workflow, IReadOnlyList<UiBlock> blocks)
    {
        if (blocks.Any(b => b.Type == UiBlockTypes.Confirmation))
            return "I've prepared the summary below. Please review it and press Confirm (or reply \"yes\") to go ahead, or tell me what to change.";
        if (blocks.Count > 0)
            return "Here is what I found (see below). The AI service is busy right now, so my reply is brief — just tell me how you'd like to continue.";
        return "I'm having trouble reaching the AI service right now. Please try again in a moment, or ask for a member of our team.";
    }

    private ToolContext CreateToolContext(AgentConfiguration agent, WorkflowContext workflow) => new()
    {
        TenantId = agent.TenantId,
        UserId = user.UserId,
        Roles = user.Roles,
        Agent = agent,
        Workflow = workflow,
        CorrelationId = System.Diagnostics.Activity.Current?.TraceId.ToString() ?? Guid.NewGuid().ToString("N"),
        IsDemo = IsDemo(agent),
    };

    private void TouchConversation(Conversation conversation, AgentConfiguration agent)
    {
        conversation.LastActivityAt = DateTime.UtcNow;
        conversation.ExpiresAt = DateTime.UtcNow.AddMinutes(agent.SessionTimeoutMinutes);
    }

    private bool IsDemo(AgentConfiguration agent) =>
        agent.IntegrationMode == IntegrationMode.Mock || (agents.Find(agent.AgentType)?.UsesMockIntegrations ?? true);

    private static string StatusText(string toolName) => toolName switch
    {
        _ when toolName.Contains("slot") || toolName.Contains("availab") || toolName.Contains("inventory") => "Checking availability…",
        _ when toolName.StartsWith("verify") => "Verifying identity…",
        _ when toolName.StartsWith("search") || toolName.StartsWith("get") => "Looking that up…",
        _ when toolName.StartsWith("prepare") || toolName.StartsWith("calculate") => "Preparing your summary…",
        _ when toolName.Contains("handover") => "Connecting you with our team…",
        _ => "Working on it…",
    };

    private sealed record LlmCallInfo(string Provider, string Model, decimal Cost, long LatencyMs);
}

public sealed class LlmNotConfiguredException() : Exception("No LLM provider is configured.");
