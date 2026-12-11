using System.Diagnostics;
using Microsoft.Agents.AI;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using OrderBookingAgent.AI.Configuration;
using OrderBookingAgent.AI.Guardrails;
using OrderBookingAgent.AI.Prompts;
using OrderBookingAgent.AI.Providers;
using OrderBookingAgent.AI.Tools;
using OrderBookingAgent.Application.Agent;
using OrderBookingAgent.Application.Sessions;
using OrderBookingAgent.Application.Services;

namespace OrderBookingAgent.AI;

public sealed class SessionNotFoundException(string sessionId) : Exception($"Session '{sessionId}' was not found or has expired.");

/// <summary>
/// Orchestrates one customer turn: deterministic guardrails -> deterministic confirmation capture -> Microsoft Agent
/// Framework <see cref="ChatClientAgent"/> with function calling (intelligence + execution) -> output guard ->
/// session memory update. The agent is single-agent / multi-tool.
/// </summary>
public sealed class OrderBookingAgentService(
    ChatClientProvider provider,
    OrderAgentTools tools,
    ToolExecutionContext toolContext,
    SessionService sessions,
    SessionLockProvider sessionLocks,
    DraftOrderService drafts,
    IOptions<AiOptions> aiOptions,
    ILoggerFactory loggerFactory,
    IServiceProvider services) : IAgentChatService
{
    private readonly AgentBehaviorOptions _behavior = aiOptions.Value.Agent;
    private readonly ILogger _logger = loggerFactory.CreateLogger<OrderBookingAgentService>();

    public AiProviderInfo Provider => provider.Info;

    public async Task<AgentChatResult> ChatAsync(string sessionId, string message, CancellationToken ct = default)
    {
        using var _ = await sessionLocks.AcquireAsync(sessionId, ct);
        using var scope = _logger.BeginScope(new Dictionary<string, object> { ["SessionId"] = sessionId });
        var sw = Stopwatch.StartNew();

        var session = await sessions.GetAsync(sessionId, ct) ?? throw new SessionNotFoundException(sessionId);

        // ---- Guardrail 1: size + prompt-injection screening (deterministic, before any LLM call).
        var screening = PromptInjectionGuard.Screen(message);
        if (screening.SanitizedText.Length == 0 || screening.SanitizedText.Length > _behavior.MaxMessageLength || screening.IsBlocked)
        {
            var reply = screening.IsBlocked
                ? PromptInjectionGuard.BlockedReply
                : $"Please send a message between 1 and {_behavior.MaxMessageLength} characters.";
            if (screening.IsBlocked)
            {
                session.GuardrailViolations++;
                _logger.LogWarning("Blocked customer message by guardrail: {Reasons}", string.Join(",", screening.Reasons));
            }

            sessions.AppendTurn(session, "user", Truncate(screening.SanitizedText, 500));
            sessions.AppendTurn(session, "assistant", reply);
            await sessions.SaveAsync(session, ct);
            return await BuildResultAsync(session, reply, AgentRunStatus.Blocked, escalation: false,
                screening.IsBlocked ? [$"Message blocked by guardrail ({string.Join(", ", screening.Reasons)})."] : ["Invalid message length."], ct);
        }

        var userText = screening.SanitizedText;

        // ---- Guardrail 2: explicit confirmation is detected from the CUSTOMER'S OWN TEXT, never from the model.
        session.ConfirmationGrant = null;
        var confirmationRecorded = false;
        if (session.WorkflowState == WorkflowState.AwaitingConfirmation && session.PendingConfirmation is { } pending
            && ConfirmationDetector.IsExplicitConfirmation(userText))
        {
            session.ConfirmationGrant = new ConfirmationGrant
            {
                OrderId = pending.OrderId,
                Version = pending.Version,
                GrantedAtUtc = DateTime.UtcNow,
                Evidence = Truncate(userText, 80)
            };
            confirmationRecorded = true;
            _logger.LogInformation("Explicit customer confirmation recorded for order {OrderId} v{Version}", pending.OrderId, pending.Version);
        }

        await sessions.SaveAsync(session, ct);

        // ---- Build the model input: trusted backend context + bounded history + the new message.
        var draft = await drafts.GetCurrentDraftSummaryAsync(session, ct);
        var messages = new List<ChatMessage>
        {
            new(ChatRole.System, AgentInstructions.BuildContext(session, draft, confirmationRecorded))
        };
        messages.AddRange(session.History.TakeLast(_behavior.MaxHistoryTurns)
            .Where(t => t.Role is "user" or "assistant")
            .Select(t => new ChatMessage(t.Role == "user" ? ChatRole.User : ChatRole.Assistant, t.Content)));
        messages.Add(new ChatMessage(ChatRole.User, userText));

        toolContext.Initialize(sessionId, _behavior.MaxToolCallsPerTurn);

        var status = AgentRunStatus.Completed;
        var escalation = false;
        var warnings = new List<string>();
        string replyText;

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(Math.Max(5, _behavior.TimeoutSeconds)));
        try
        {
            var agent = CreateAgent();
            var response = await agent.RunAsync(messages, session: null, options: null, cancellationToken: timeout.Token);
            replyText = response.Text;
            if (string.IsNullOrWhiteSpace(replyText))
            {
                warnings.Add("The AI returned no text (tool iteration limit reached or empty response).");
                replyText = "I wasn't able to finish that request. Could you rephrase it, or would you like me to connect you with a human agent?";
                escalation = true;
            }
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            status = AgentRunStatus.TimedOut;
            escalation = true;
            replyText = "Sorry, that took too long to process. No order was placed. Please try again, or ask for a human agent.";
            _logger.LogWarning("Agent run timed out after {Seconds}s", _behavior.TimeoutSeconds);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            status = AgentRunStatus.Failed;
            escalation = true;
            replyText = "Sorry, I ran into a technical problem with the AI service. No order was placed. Please try again shortly, or ask for a human agent.";
            _logger.LogError(ex, "Agent run failed");
        }

        // Reload: tools changed the session through the business services.
        session = await sessions.GetAsync(sessionId, ct) ?? session;

        // ---- Guardrail 3: output check — no unverified order numbers.
        var (safeReply, replyWarnings) = ResponseGuard.Sanitize(replyText,
            n => toolContext.IsVerifiedOrderNumber(n) || session.ConfirmedOrderNumbers.Contains(n, StringComparer.OrdinalIgnoreCase));
        warnings.AddRange(replyWarnings);

        var failedTools = toolContext.Records.Count(r => r.Status == ToolExecutionStatus.Failed);
        if (failedTools >= 3) escalation = true;

        // Confirmation is single-use and valid only for this turn.
        session.ConfirmationGrant = null;
        sessions.AppendTurn(session, "user", userText);
        sessions.AppendTurn(session, "assistant", safeReply);
        await sessions.SaveAsync(session, ct);

        _logger.LogInformation("Agent turn {Status} in {ElapsedMs} ms with {ToolCalls} tool call(s); workflow {Workflow}",
            status, sw.ElapsedMilliseconds, toolContext.Records.Count, session.WorkflowState);
        return await BuildResultAsync(session, safeReply, status, escalation, warnings, ct);
    }

    private AIAgent CreateAgent()
    {
        var pipeline = new ChatClientBuilder(provider.Client)
            .UseFunctionInvocation(loggerFactory, f =>
            {
                f.MaximumIterationsPerRequest = Math.Max(1, _behavior.MaxToolIterations);
                f.MaximumConsecutiveErrorsPerRequest = 2;
                f.IncludeDetailedErrors = false;
                f.AllowConcurrentInvocation = false;
            })
            .Build(services);

        return new ChatClientAgent(pipeline, new ChatClientAgentOptions
        {
            Name = "OrderBookingAgent",
            Description = "Single agent with business tools for product search, draft orders and booking.",
            UseProvidedChatClientAsIs = true,
            ChatOptions = new ChatOptions
            {
                Instructions = AgentInstructions.System,
                Tools = tools.CreateTools(),
                ToolMode = ChatToolMode.Auto,
                Temperature = _behavior.Temperature,
                AllowMultipleToolCalls = true
            }
        }, loggerFactory, services);
    }

    private async Task<AgentChatResult> BuildResultAsync(AgentSessionState session, string reply, AgentRunStatus status, bool escalation,
        IReadOnlyList<string> warnings, CancellationToken ct)
    {
        var draft = await drafts.GetCurrentDraftSummaryAsync(session, ct);
        return new AgentChatResult(
            session.SessionId,
            reply,
            status,
            session.WorkflowState.ToString(),
            provider.Info,
            toolContext.Products,
            draft,
            toolContext.ConfirmedOrder,
            session.WorkflowState == WorkflowState.AwaitingConfirmation && session.PendingConfirmation is not null,
            escalation,
            toolContext.Records,
            warnings);
    }

    private static string Truncate(string value, int max) => value.Length <= max ? value : value[..max];
}
