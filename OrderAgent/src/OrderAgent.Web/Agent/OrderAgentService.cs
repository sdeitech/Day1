using System.Text.Json;
using Anthropic;
using Anthropic.Models.Beta.Messages;
using Microsoft.Extensions.Options;
using OrderAgent.Web.Models;

namespace OrderAgent.Web.Agent;

public interface IOrderAgentService
{
    Task<AgentResponse> ChatAsync(string? conversationId, string message, CancellationToken ct);
    Task<AgentResponse> ResolveApprovalsAsync(string conversationId, IReadOnlyList<ApprovalDecision> decisions, CancellationToken ct);
    bool EndConversation(string conversationId);
}

/// <summary>
/// The agent loop: send the history to Claude, run the tools it asks for, repeat until it answers.
/// When Claude asks for a write action the loop pauses and returns <c>awaiting_approval</c>;
/// <see cref="ResolveApprovalsAsync"/> applies the operator's decisions and resumes it.
/// </summary>
public class OrderAgentService(
    AnthropicClient client,
    OrderTools tools,
    IConversationStore conversations,
    IOptions<AgentOptions> options,
    ILogger<OrderAgentService> logger) : IOrderAgentService
{
    private readonly AgentOptions _opt = options.Value;

    public async Task<AgentResponse> ChatAsync(string? conversationId, string message, CancellationToken ct)
    {
        var conv = string.IsNullOrWhiteSpace(conversationId) ? conversations.Create() : conversations.Get(conversationId);
        await conv.Gate.WaitAsync(ct);
        try
        {
            if (conv.Pending.Count > 0)
                throw new ConversationConflictException("Approve or reject the pending action first.");

            var mark = conv.History.Count;
            conv.History.Add(new BetaUserMessageParam { Content = message });
            try
            {
                return await RunLoopAsync(conv, new TurnLog(), ct);
            }
            catch when (conv.Pending.Count == 0)
            {
                // The Claude call failed: drop this turn so the user can simply retry.
                conv.History.RemoveRange(mark, conv.History.Count - mark);
                throw;
            }
        }
        finally
        {
            conv.Gate.Release();
        }
    }

    public async Task<AgentResponse> ResolveApprovalsAsync(
        string conversationId, IReadOnlyList<ApprovalDecision> decisions, CancellationToken ct)
    {
        var conv = conversations.Get(conversationId);
        await conv.Gate.WaitAsync(ct);
        try
        {
            if (conv.Pending.Count == 0)
                throw new ConversationConflictException("There are no actions waiting for approval.");
            if (decisions.GroupBy(d => d.ActionId).Any(g => g.Count() > 1))
                throw new ConversationConflictException("Each actionId may appear only once.");

            var byId = decisions.ToDictionary(d => d.ActionId, d => d.Approved);
            var missing = conv.Pending.Where(p => !byId.ContainsKey(p.ActionId)).Select(p => p.ActionId).ToList();
            if (missing.Count > 0)
                throw new ConversationConflictException($"A decision is required for every pending action. Missing: {string.Join(", ", missing)}");

            var log = new TurnLog();
            var results = new List<BetaContentBlockParam>(conv.HeldResults);
            foreach (var action in conv.Pending)
            {
                var approved = byId[action.ActionId];
                var result = approved
                    ? tools.ExecuteWrite(action.Tool, action.Input)
                    : new ToolResult("The operator declined this action. Nothing was changed.", true);

                logger.LogInformation("Action {ActionId} ({Tool}) {Decision}", action.ActionId, action.Tool,
                    approved ? "approved" : "declined");
                log.Tools.Add(new ToolCallDto(action.Tool, Describe(action.Input), result.Content, result.IsError));
                results.Add(ToolResultBlock(action.ActionId, result));
            }

            // Decisions are final (the order may already exist), so commit them before calling Claude again.
            conv.Pending.Clear();
            conv.HeldResults.Clear();
            conv.History.Add(new BetaUserMessageParam { Content = results });
            var mark = conv.History.Count;

            try
            {
                return await RunLoopAsync(conv, log, ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException || !ct.IsCancellationRequested)
            {
                // The action already happened; report it even if Claude's follow-up failed.
                logger.LogWarning(ex, "Claude follow-up after approval failed in {Id}", conv.Id);
                // Drop the partial follow-up and close the tool-result turn so the next user message is valid.
                conv.History.RemoveRange(mark, conv.History.Count - mark);
                conv.Pending.Clear();
                conv.HeldResults.Clear();
                conv.History.Add(new BetaAssistantMessageParam { Content = "(The follow-up reply failed; the actions above were applied.)" });
                log.Reply.Add("The action was processed, but I couldn't write a reply. Check the orders panel.");
                return Done(conv, log, AgentStatus.Completed);
            }
        }
        finally
        {
            conv.Gate.Release();
        }
    }

    public bool EndConversation(string conversationId) => conversations.Remove(conversationId);

    // ------------------------------------------------------------------

    private async Task<AgentResponse> RunLoopAsync(Conversation conv, TurnLog log, CancellationToken ct)
    {
        for (int step = 0; step < _opt.MaxStepsPerTurn; step++)
        {
            BetaMessage response = await client.Beta.Messages.Create(BuildRequest(conv), ct);

            logger.LogDebug("Claude step {Step}: stop={Stop} in={In} out={Out}", step,
                response.StopReason?.Raw(), response.Usage.InputTokens, response.Usage.OutputTokens);

            // Echo the assistant turn back unchanged so thinking blocks stay valid.
            conv.History.Add(new BetaAssistantMessageParam
            {
                Content = response.Content.Select(b => new BetaContentBlockParam(b.Json)).ToList(),
            });

            var toolUses = new List<BetaToolUseBlock>();
            foreach (var block in response.Content)
            {
                if (block.TryPickText(out BetaTextBlock? text) && !string.IsNullOrWhiteSpace(text.Text))
                    log.Reply.Add(text.Text.Trim());
                else if (block.TryPickToolUse(out BetaToolUseBlock? use))
                    toolUses.Add(use);
            }

            switch (response.StopReason?.Raw())
            {
                case "refusal":
                    return Done(conv, log, AgentStatus.Refused);
                case "max_tokens" when toolUses.Count > 0:
                    // A cut-off tool input can still parse as valid JSON; never run it.
                    throw new InvalidOperationException("Claude's tool call was truncated at max_tokens.");
                case "pause_turn":
                    continue;
                case "tool_use" when toolUses.Count > 0:
                    break;
                default:
                    return Done(conv, log, AgentStatus.Completed);
            }

            // Run read tools now; check write tools and park them for approval.
            var results = new List<BetaContentBlockParam>();
            foreach (var use in toolUses)
            {
                if (OrderTools.RequiresApproval(use.Name))
                {
                    var preview = tools.Preview(use.Name, use.Input);
                    if (preview.IsError)
                    {
                        // Invalid request (bad SKU, low stock...): let Claude handle it, no human needed.
                        log.Tools.Add(new ToolCallDto(use.Name, Describe(use.Input), preview.Content, true));
                        results.Add(ToolResultBlock(use.ID, preview));
                    }
                    else
                    {
                        conv.Pending.Add(new PendingAction(use.ID, use.Name, use.Input, preview.Content));
                    }
                    continue;
                }

                var result = tools.ExecuteRead(use.Name, use.Input);
                log.Tools.Add(new ToolCallDto(use.Name, Describe(use.Input), result.Content, result.IsError));
                results.Add(ToolResultBlock(use.ID, result));
            }

            if (conv.Pending.Count > 0)
            {
                // Every tool_result for this turn must go back in one message, so hold these until approval.
                conv.HeldResults.AddRange(results);
                return Done(conv, log, AgentStatus.AwaitingApproval);
            }

            conv.History.Add(new BetaUserMessageParam { Content = results });
        }

        logger.LogWarning("Conversation {Id} hit the step limit of {Max}", conv.Id, _opt.MaxStepsPerTurn);
        log.Reply.Add("I stopped because this request took too many steps. Please try a simpler request.");
        return Done(conv, log, AgentStatus.StepLimitReached);
    }

    private MessageCreateParams BuildRequest(Conversation conv) => new()
    {
        Model = _opt.Model,
        MaxTokens = _opt.MaxTokens,
        System = AgentPrompt.System,
        Messages = conv.History,
        Tools = OrderTools.Definitions.Select(t => (BetaToolUnion)t).ToList(),
        OutputConfig = new BetaOutputConfig { Effort = ParseEffort(_opt.Effort) },
        // If a safety classifier declines, the API retries on its recommended fallback model.
        Betas = ["server-side-fallback-2026-07-01"],
        Fallbacks = new Default(),
    };

    private static Effort ParseEffort(string value) => value.ToLowerInvariant() switch
    {
        "low" => Effort.Low,
        "high" => Effort.High,
        "xhigh" => Effort.Xhigh,
        "max" => Effort.Max,
        _ => Effort.Medium,
    };

    private static BetaContentBlockParam ToolResultBlock(string toolUseId, ToolResult r) =>
        new BetaToolResultBlockParam { ToolUseID = toolUseId, Content = r.Content, IsError = r.IsError };

    private static string Describe(IReadOnlyDictionary<string, JsonElement> input) => JsonSerializer.Serialize(input);

    private static AgentResponse Done(Conversation conv, TurnLog log, string status) => new(
        conv.Id,
        status,
        string.Join("\n\n", log.Reply),
        conv.Pending.Select(p => new PendingActionDto(p.ActionId, p.Tool, p.Summary)).ToList(),
        log.Tools);

    private sealed class TurnLog
    {
        public List<string> Reply { get; } = [];
        public List<ToolCallDto> Tools { get; } = [];
    }
}
