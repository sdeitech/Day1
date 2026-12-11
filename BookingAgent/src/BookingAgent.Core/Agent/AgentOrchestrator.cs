using System.Text.Json;
using System.Text.Json.Serialization;
using BookingAgent.Core.Agent.Tools;
using BookingAgent.Core.Common;
using BookingAgent.Core.Domain;
using BookingAgent.Core.Repositories;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace BookingAgent.Core.Agent;

/// <summary>
/// The single central agent. Flow: understand -> plan (the model chooses tools) -> collect missing info (the model asks)
/// -> execute (read tools immediately; commitment tools only after the user approves) -> verify -> report.
/// </summary>
public sealed class AgentOrchestrator(
    IConversationRepository conversations,
    IPendingActionRepository pendingActions,
    IUnitOfWork unitOfWork,
    IAiChatClient ai,
    IToolRegistry tools,
    IConversationLock locks,
    EmergencyGuardrail emergency,
    OutputGuardrail outputGuardrail,
    TimeProvider time,
    IOptions<AgentOptions> options,
    ILogger<AgentOrchestrator> logger) : IAgentOrchestrator
{
    private static readonly JsonSerializerOptions Json = new() { Converters = { new JsonStringEnumConverter() } };
    private readonly AgentOptions _opt = options.Value;

    private sealed class Turn(List<AiMessage> history)
    {
        public List<AiMessage> History { get; } = history;
        public int Persisted { get; set; } = history.Count;
        public List<AgentStep> Steps { get; } = [];
    }

    // ------------------------------------------------------------------ public API

    public async Task<Guid> StartConversationAsync(string userId, CancellationToken ct)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var conversation = new Conversation { UserId = userId, CreatedUtc = now, UpdatedUtc = now };
        conversations.Add(conversation);
        await unitOfWork.SaveChangesAsync(ct);
        return conversation.Id;
    }

    public async Task<ConversationView> GetConversationAsync(string userId, Guid conversationId, CancellationToken ct)
    {
        await GetOwnedAsync(conversationId, userId, ct);

        var rows = await conversations.GetMessagesAsync(conversationId, ct);
        var display = new List<DisplayMessage>();
        var seen = new List<AiMessage>();
        foreach (var row in rows)
        {
            var blocks = Deserialize(row.ContentJson);
            seen.Add(new AiMessage(row.Role, blocks));

            var text = JoinText(blocks);
            if (text.Length == 0) continue; // tool-only turns are not shown

            // Re-apply the output guardrail so an unbacked claim stored earlier is never shown again after a reload.
            if (row.Role == AiMessage.Assistant && outputGuardrail.FindViolation(text, seen) is not null)
                text = OutputGuardrail.SafeReplacement;

            display.Add(new DisplayMessage(row.Role, text, DateTime.SpecifyKind(row.CreatedUtc, DateTimeKind.Utc),
                IsEmergency: row.Role == AiMessage.Assistant && text == EmergencyGuardrail.Response));
        }

        var pending = await pendingActions.GetOpenForConversationAsync(conversationId, ct);
        return new ConversationView(conversationId, display, pending is null ? null : ToView(pending));
    }

    public async Task<AgentReply> SendMessageAsync(string userId, Guid conversationId, string text, CancellationToken ct)
    {
        text = InputSanitizer.Clean(text);
        if (text.Length == 0)
            throw new RequestValidationException("Message must not be empty.");
        if (text.Length > _opt.MaxUserMessageLength)
            throw new RequestValidationException($"Message is too long (max {_opt.MaxUserMessageLength} characters).");

        await using var _ = await locks.AcquireAsync(conversationId, ct);
        await GetOwnedAsync(conversationId, userId, ct);

        var open = await pendingActions.GetOpenForConversationAsync(conversationId, ct);

        // Emergency guardrail: checked before anything else, and the model is never called.
        if (emergency.IsEmergency(text))
        {
            logger.LogWarning("Emergency guardrail triggered in conversation {ConversationId}", conversationId);
            if (open is null)
            {
                var emergencyTurn = await LoadTurnAsync(conversationId, ct);
                emergencyTurn.History.Add(new AiMessage(AiMessage.User, [new AiBlock(AiBlockKind.Text, Text: text)]));
                emergencyTurn.History.Add(new AiMessage(AiMessage.Assistant, [new AiBlock(AiBlockKind.Text, Text: EmergencyGuardrail.Response)]));
                await PersistAsync(conversationId, emergencyTurn, ct);
            }
            // With a confirmation still open the history can't take another user turn; answer without storing it.
            return new AgentReply(EmergencyGuardrail.Response, [], open is null ? null : ToView(open), IsEmergency: true);
        }

        // The model's last tool call is still waiting for a tool result, so no new user turn can be sent yet.
        if (open is not null)
            throw new ConflictException("ACTION_PENDING", "Please approve or decline the pending confirmation first.");

        var turn = await LoadTurnAsync(conversationId, ct);
        if (turn.History.Count >= _opt.MaxHistoryMessages)
            throw new ConflictException("CONVERSATION_TOO_LONG", "This conversation is too long. Please start a new one.");

        turn.History.Add(new AiMessage(AiMessage.User, [new AiBlock(AiBlockKind.Text, Text: text)]));
        return await RunLoopAsync(conversationId, userId, turn, ct);
    }

    public async Task<AgentReply> ResolveActionAsync(string userId, Guid conversationId, Guid actionId, bool approve, CancellationToken ct)
    {
        await using var _ = await locks.AcquireAsync(conversationId, ct);
        await GetOwnedAsync(conversationId, userId, ct);

        var action = await pendingActions.GetAsync(actionId, ct);
        if (action is null || action.UserId != userId || action.ConversationId != conversationId)
            throw new NotFoundException("Action not found.");
        if (action.Status != PendingActionStatus.Pending)
            throw new ConflictException("ACTION_ALREADY_RESOLVED", "This action was already resolved.");

        var tool = tools.Find(action.ToolName) as ICommitTool
                   ?? throw new InvalidOperationException($"Pending action references unknown commit tool '{action.ToolName}'.");

        var now = time.GetUtcNow().UtcDateTime;
        ToolOutcome outcome;

        if (!approve)
        {
            await TransitionOrConflictAsync(action.Id, PendingActionStatus.Pending, PendingActionStatus.Declined, now, ct);
            logger.LogInformation("Action {ActionId} ({Tool}) declined by user {UserId}", action.Id, action.ToolName, userId);
            outcome = new ToolOutcome(false,
                ToolJson.Serialize(new { status = "DECLINED_BY_USER", note = "The user declined. Nothing was done." }),
                "Cancelled. Nothing was done.");
        }
        else if (now > action.ExpiresUtc)
        {
            await TransitionOrConflictAsync(action.Id, PendingActionStatus.Pending, PendingActionStatus.Expired, now, ct);
            outcome = ToolJson.Error("The confirmation expired before it was approved. Nothing was done; ask the user if they want to start again.");
        }
        else
        {
            // Claim the action atomically: a double click or a second tab loses this race and gets a 409.
            await TransitionOrConflictAsync(action.Id, PendingActionStatus.Pending, PendingActionStatus.Executing, now, ct);
            outcome = await ExecuteApprovedAsync(tool, action, userId, ct);
        }

        // Record the tool result first, so history stays valid even if the next AI call fails.
        var turn = await LoadTurnAsync(conversationId, ct);
        var results = Deserialize(action.SiblingResultsJson).ToList();
        results.Add(new AiBlock(AiBlockKind.ToolResult, Text: outcome.Json, ToolUseId: action.ToolUseId, IsError: outcome.IsError));
        turn.History.Add(new AiMessage(AiMessage.User, results));
        await PersistAsync(conversationId, turn, ct);

        try
        {
            return await RunLoopAsync(conversationId, userId, turn, ct);
        }
        catch (AiUnavailableException ex)
        {
            // The action is already done (or refused). Never hide that behind an AI outage.
            logger.LogWarning(ex, "AI unavailable after resolving action {ActionId}", action.Id);
            return new AgentReply($"{outcome.Summary} (I couldn't write a fuller reply right now.)", turn.Steps, null);
        }
    }

    // ------------------------------------------------------------------ the loop

    private async Task<AgentReply> RunLoopAsync(Guid conversationId, string userId, Turn turn, CancellationToken ct)
    {
        var context = new ToolContext(userId, conversationId);
        var system = AgentPrompts.System(DateOnly.FromDateTime(time.GetLocalNow().DateTime));

        for (var round = 0; round < _opt.MaxToolRounds; round++)
        {
            var response = await ai.CompleteAsync(new AiRequest(system, tools.Definitions, turn.History), ct);

            if (response.StopReason is AiStopReason.Refusal or AiStopReason.MaxTokens)
            {
                // Nothing from this exchange is stored, so the conversation stays valid.
                var text = response.StopReason == AiStopReason.Refusal
                    ? "I can't help with that request."
                    : "My reply was cut off. Please try again or rephrase.";
                return new AgentReply(text, turn.Steps, null);
            }

            var toolUses = response.Blocks.Where(b => b.Kind == AiBlockKind.ToolUse).ToList();

            if (response.StopReason != AiStopReason.ToolUse || toolUses.Count == 0)
            {
                // Final answer: it must not claim anything the tools did not confirm.
                var blocks = response.Blocks;
                var text = JoinText(blocks);
                var violation = outputGuardrail.FindViolation(text, turn.History);
                if (violation is not null)
                {
                    logger.LogWarning("Output guardrail replaced an assistant reply in conversation {ConversationId}: {Reason}", conversationId, violation);
                    // Safe to rewrite: a final answer has no tool call, so its thinking blocks are not replayed later.
                    blocks = [new AiBlock(AiBlockKind.Text, Text: OutputGuardrail.SafeReplacement)];
                    text = OutputGuardrail.SafeReplacement;
                }

                turn.History.Add(new AiMessage(AiMessage.Assistant, blocks));
                await PersistAsync(conversationId, turn, ct);
                return new AgentReply(text.Length > 0 ? text : "Sorry, I couldn't come up with a reply.", turn.Steps, null);
            }

            turn.History.Add(new AiMessage(AiMessage.Assistant, response.Blocks));

            var results = new List<AiBlock>();
            PendingAction? pending = null;

            foreach (var use in toolUses)
            {
                var tool = tools.Find(use.ToolName ?? "");
                if (tool is null)
                {
                    results.Add(ErrorResult(use, "Unknown tool."));
                    continue;
                }
                if (pending is not null)
                {
                    results.Add(ErrorResult(use, "Not run: only one action can wait for approval at a time. Call it again after the user decides."));
                    continue;
                }

                using var doc = ParseInput(use.InputJson);
                if (doc is null)
                {
                    results.Add(ErrorResult(use, "Tool input was not valid JSON."));
                    continue;
                }

                if (tool is ICommitTool commit)
                {
                    // Rate guardrail: bounds how many bookings/orders one account can request, whatever the model does.
                    var since = time.GetUtcNow().UtcDateTime.AddHours(-1);
                    if (await pendingActions.CountCreatedSinceAsync(userId, since, ct) >= _opt.MaxCommitActionsPerHour)
                    {
                        logger.LogWarning("Commit rate limit reached for user {UserId}", userId);
                        results.Add(ErrorResult(use, "The user has reached the hourly limit for booking and order requests. Tell them to try again later."));
                        turn.Steps.Add(new AgentStep(tool.Definition.Name, tool.Label, true));
                        continue;
                    }

                    try
                    {
                        var prompt = await commit.PrepareAsync(context, doc.RootElement, ct);
                        pending = NewPending(conversationId, userId, use, commit, prompt);
                        turn.Steps.Add(new AgentStep(tool.Definition.Name, tool.Label, false));
                    }
                    catch (BusinessRuleException ex)
                    {
                        results.Add(ErrorResult(use, ex.Message));
                        turn.Steps.Add(new AgentStep(tool.Definition.Name, tool.Label, true));
                    }
                }
                else if (tool is IReadTool read)
                {
                    var outcome = await RunReadToolAsync(read, context, doc.RootElement, ct);
                    results.Add(new AiBlock(AiBlockKind.ToolResult, Text: outcome.Json, ToolUseId: use.ToolUseId, IsError: outcome.IsError));
                    turn.Steps.Add(new AgentStep(tool.Definition.Name, tool.Label, outcome.IsError));
                }
            }

            if (pending is not null)
            {
                pending.SiblingResultsJson = JsonSerializer.Serialize(results, Json);
                pendingActions.Add(pending);
                await PersistAsync(conversationId, turn, ct); // messages + pending action in one save
                logger.LogInformation("Action {ActionId} ({Tool}) awaiting approval from user {UserId}", pending.Id, pending.ToolName, userId);
                // The model's words next to a confirmation card are shown unless they claim the action is already done.
                var cardText = JoinText(response.Blocks);
                if (outputGuardrail.FindViolation(cardText, turn.History) is not null)
                    cardText = "Please review the details below. Nothing is booked or ordered until you approve.";
                return new AgentReply(cardText, turn.Steps, ToView(pending));
            }

            turn.History.Add(new AiMessage(AiMessage.User, results));
        }

        await PersistAsync(conversationId, turn, ct);
        return new AgentReply("I couldn't finish that in a safe number of steps. Nothing further was done.", turn.Steps, null);
    }

    private async Task<ToolOutcome> RunReadToolAsync(IReadTool tool, ToolContext context, JsonElement input, CancellationToken ct)
    {
        try
        {
            return await tool.ExecuteAsync(context, input, ct);
        }
        catch (BusinessRuleException ex)
        {
            return ToolJson.Error(ex.Message);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Boundary between the model and our services: log details, give the model a generic message.
            logger.LogError(ex, "Read tool {Tool} failed", tool.Definition.Name);
            return ToolJson.Error("The service failed unexpectedly. Tell the user and do not guess.");
        }
    }

    private async Task<ToolOutcome> ExecuteApprovedAsync(ICommitTool tool, PendingAction action, string userId, CancellationToken requestCt)
    {
        _ = requestCt; // Once approved we finish and record the result even if the browser disconnects.
        var context = new ToolContext(userId, action.ConversationId);
        var prompt = JsonSerializer.Deserialize<ConfirmationPrompt>(action.PromptJson, Json)!;
        var finalStatus = PendingActionStatus.Failed;
        ToolOutcome outcome;

        try
        {
            using var doc = JsonDocument.Parse(action.InputJson);
            outcome = await tool.ExecuteApprovedAsync(context, doc.RootElement, prompt.Fingerprint, CancellationToken.None);
            if (!outcome.IsError) finalStatus = PendingActionStatus.Executed;
        }
        catch (BusinessRuleException ex)
        {
            outcome = ToolJson.Error(ex.Message);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Approved action {ActionId} ({Tool}) failed unexpectedly", action.Id, action.ToolName);
            outcome = ToolJson.Error(
                "The action may or may not have completed. Do not retry it: check with the list tools first, then tell the user.");
        }

        await pendingActions.TryTransitionAsync(action.Id, PendingActionStatus.Executing, finalStatus,
            time.GetUtcNow().UtcDateTime, CancellationToken.None);
        logger.LogInformation("Action {ActionId} ({Tool}) finished as {Status} for user {UserId}",
            action.Id, action.ToolName, finalStatus, userId);
        return outcome;
    }

    // ------------------------------------------------------------------ helpers

    private PendingAction NewPending(Guid conversationId, string userId, AiBlock use, ICommitTool tool, ConfirmationPrompt prompt)
    {
        var now = time.GetUtcNow().UtcDateTime;
        return new PendingAction
        {
            ConversationId = conversationId,
            UserId = userId,
            ToolUseId = use.ToolUseId ?? "",
            ToolName = tool.Definition.Name,
            InputJson = use.InputJson ?? "{}",
            PromptJson = JsonSerializer.Serialize(prompt, Json),
            Status = PendingActionStatus.Pending,
            CreatedUtc = now,
            ExpiresUtc = now.AddMinutes(_opt.PendingActionMinutes),
        };
    }

    private PendingActionView ToView(PendingAction action)
    {
        var prompt = JsonSerializer.Deserialize<ConfirmationPrompt>(action.PromptJson, Json)!;
        return new PendingActionView(action.Id, action.ToolName, prompt.Title, prompt.Lines,
            DateTime.SpecifyKind(action.ExpiresUtc, DateTimeKind.Utc)); // SQLite returns Kind=Unspecified; the UI needs the Z
    }

    private async Task TransitionOrConflictAsync(Guid id, PendingActionStatus from, PendingActionStatus to, DateTime now, CancellationToken ct)
    {
        if (!await pendingActions.TryTransitionAsync(id, from, to, now, ct))
            throw new ConflictException("ACTION_ALREADY_RESOLVED", "This action was already resolved.");
    }

    private async Task<Conversation> GetOwnedAsync(Guid conversationId, string userId, CancellationToken ct)
        => await conversations.GetOwnedAsync(conversationId, userId, ct)
           ?? throw new NotFoundException("Conversation not found.");

    private async Task<Turn> LoadTurnAsync(Guid conversationId, CancellationToken ct)
    {
        var rows = await conversations.GetMessagesAsync(conversationId, ct);
        return new Turn(rows.Select(r => new AiMessage(r.Role, Deserialize(r.ContentJson))).ToList());
    }

    private async Task PersistAsync(Guid conversationId, Turn turn, CancellationToken ct)
    {
        var now = time.GetUtcNow().UtcDateTime;
        for (var i = turn.Persisted; i < turn.History.Count; i++)
        {
            conversations.AddMessage(new ConversationMessage
            {
                ConversationId = conversationId,
                Sequence = i,
                Role = turn.History[i].Role,
                ContentJson = JsonSerializer.Serialize(turn.History[i].Blocks, Json),
                CreatedUtc = now,
            });
        }

        try
        {
            await unitOfWork.SaveChangesAsync(ct);
        }
        catch (DuplicateRecordException)
        {
            throw new ConflictException("CONVERSATION_BUSY", "The conversation changed in another request. Please reload and try again.");
        }

        turn.Persisted = turn.History.Count;
        await conversations.TouchAsync(conversationId, now, ct);
    }

    private static AiBlock ErrorResult(AiBlock use, string message)
        => new(AiBlockKind.ToolResult, Text: ToolJson.Serialize(new { error = message }), ToolUseId: use.ToolUseId, IsError: true);

    private static JsonDocument? ParseInput(string? json)
    {
        try { return JsonDocument.Parse(string.IsNullOrWhiteSpace(json) ? "{}" : json); }
        catch (JsonException) { return null; }
    }

    private static IReadOnlyList<AiBlock> Deserialize(string json)
        => JsonSerializer.Deserialize<List<AiBlock>>(json, Json) ?? [];

    private static string JoinText(IEnumerable<AiBlock> blocks)
        => string.Join("\n", blocks.Where(b => b.Kind == AiBlockKind.Text && !string.IsNullOrWhiteSpace(b.Text)).Select(b => b.Text!.Trim()));
}
