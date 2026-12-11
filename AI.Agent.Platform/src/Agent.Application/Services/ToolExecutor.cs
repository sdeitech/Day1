using System.Diagnostics;
using System.Text.Json;
using Agent.Application.Abstractions;
using Agent.Domain.Entities;
using Agent.Domain.Enums;
using Agent.Domain.Exceptions;
using Agent.Domain.Workflow;
using Agent.Shared.Security;
using Microsoft.Extensions.Logging;

namespace Agent.Application.Services;

/// <summary>
/// The only path through which tools run. Enforces: registration, admin enablement, role permissions,
/// identity verification, workflow state, server-side confirmation for commits, argument size/shape,
/// timeouts, and writes a masked execution log.
/// </summary>
public sealed class ToolExecutor(
    IToolRegistry registry,
    IAgentRegistry agents,
    IAgentConfigurationService configurations,
    IConfirmationService confirmations,
    IAgentDbContext db,
    ILogger<ToolExecutor> logger) : IToolExecutor
{
    private const int MaxArgumentBytes = 8 * 1024;

    private static readonly ActivitySource Activity = new(Shared.Common.PlatformConstants.ActivitySourceName);

    public async Task<IReadOnlyList<LlmToolDefinition>> GetAvailableToolsAsync(ToolContext context, CancellationToken ct)
    {
        var permissions = await configurations.GetToolPermissionsAsync(context.Agent, ct);
        var tools = registry.GetTools(context.Agent.AgentType)
            .Where(t => IsPermitted(permissions, t.Name, context.Roles))
            .Where(t => t.Name != Tools.PlatformToolNames.SearchKnowledgeBase || context.Agent.KnowledgeEnabled);
        return [.. tools.Select(t => new LlmToolDefinition(t.Name, t.Description, t.ParametersSchema))];
    }

    public async Task<ToolExecutionOutcome> ExecuteAsync(ToolContext context, LlmToolCall call, CancellationToken ct)
    {
        using var activity = Activity.StartActivity($"tool {call.Name}");
        activity?.SetTag("agent.key", context.Agent.Key);
        activity?.SetTag("tool.name", call.Name);

        var sw = Stopwatch.StartNew();
        var outcome = await ExecuteCoreAsync(context, call, ct);
        sw.Stop();
        outcome = outcome with { DurationMs = sw.ElapsedMilliseconds };
        activity?.SetTag("tool.status", outcome.Status.ToString());

        // Data changed while a confirmation was pending → the user must confirm again.
        if (context.Workflow.ConfirmationInvalidated)
        {
            await confirmations.SupersedePendingAsync(context.Workflow, ct);
            if (context.Workflow.State == WorkflowState.AwaitingConfirmation)
                context.Workflow.TransitionTo(WorkflowState.InformationCollected);
        }

        await LogAsync(context, call, outcome, ct);
        return outcome;
    }

    private async Task<ToolExecutionOutcome> ExecuteCoreAsync(ToolContext context, LlmToolCall call, CancellationToken ct)
    {
        var tool = registry.Find(context.Agent.AgentType, call.Name);
        if (tool is null || agents.Find(context.Agent.AgentType) is null)
            return Denied(call.Name, "unknown_tool", $"Tool '{call.Name}' is not available.");

        var permissions = await configurations.GetToolPermissionsAsync(context.Agent, ct);
        if (!IsPermitted(permissions, tool.Name, context.Roles))
            return Denied(tool.Name, "tool_not_permitted", "This action is not permitted for the current user or is disabled.");

        if (tool.Policy.RequiresVerifiedIdentity && !context.Workflow.IsIdentityVerified)
            return Denied(tool.Name, "identity_verification_required",
                "Identity must be verified before this action. Ask the user for the verification details and call the verification tool first.");

        var state = context.Workflow.State;
        if (state is WorkflowState.TransactionExecuting)
            return Denied(tool.Name, "transaction_in_progress", "A transaction is currently executing. Wait for it to finish.");
        if (state is WorkflowState.Expired)
            return Denied(tool.Name, "session_expired", "This session has expired. The user must start a new conversation.");

        if (tool.Risk == ToolRiskLevel.Commit)
        {
            var accepted = context.AcceptedConfirmation;
            if (accepted is null || accepted.CommitToolName != tool.Name || accepted.Status != ConfirmationStatus.Accepted)
                return Denied(tool.Name, "confirmation_required",
                    "The user has not confirmed this action. Present the summary (prepare step) and wait for the user's explicit confirmation. Commit actions are executed by the platform after the user confirms.");
        }


        if (tool.Policy.AllowedStates is { } allowed && !allowed.Contains(state))
            return Denied(tool.Name, "invalid_workflow_state", $"This action is not allowed in workflow state {state}.");
        if (System.Text.Encoding.UTF8.GetByteCount(call.ArgumentsJson ?? string.Empty) > MaxArgumentBytes)
            return new(tool.Name, ToolExecutionStatus.InvalidArguments, ToolResult.Fail("invalid_arguments", "Arguments too large."), 0);

        JsonDocument? doc = null;
        try
        {
            doc = JsonDocument.Parse(string.IsNullOrWhiteSpace(call.ArgumentsJson) ? "{}" : call.ArgumentsJson);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
                return new(tool.Name, ToolExecutionStatus.InvalidArguments, ToolResult.Fail("invalid_arguments", "Arguments must be a JSON object."), 0);

            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(tool.Policy.Timeout);
            var result = await tool.ExecuteAsync(context, doc.RootElement, timeout.Token);
            var status = result.Success ? ToolExecutionStatus.Succeeded
                : result.ErrorCode == "invalid_arguments" ? ToolExecutionStatus.InvalidArguments
                : ToolExecutionStatus.Failed;
            return new(tool.Name, status, result, 0);
        }
        catch (JsonException)
        {
            return new(tool.Name, ToolExecutionStatus.InvalidArguments, ToolResult.Fail("invalid_arguments", "Arguments are not valid JSON."), 0);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return new(tool.Name, ToolExecutionStatus.TimedOut, ToolResult.Fail("timeout", "The service did not respond in time. Tell the user and offer to retry."), 0);
        }
        catch (WorkflowTransitionException ex)
        {
            return Denied(tool.Name, ex.Code, ex.Message);
        }
        catch (BusinessRuleException ex)
        {
            return new(tool.Name, ToolExecutionStatus.Failed, ToolResult.Fail(ex.Code, ex.Message), 0);
        }
        catch (DomainException ex)
        {
            return new(tool.Name, ToolExecutionStatus.Failed, ToolResult.Fail(ex.Code, ex.Message), 0);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogError(ex, "Tool {Tool} failed for agent {Agent}", tool.Name, context.Agent.Key);
            return new(tool.Name, ToolExecutionStatus.Failed,
                ToolResult.Fail("service_error", "The service is temporarily unavailable. Apologise, do not guess, and offer to retry or hand over to a human."), 0);
        }
        finally
        {
            doc?.Dispose();
        }
    }

    private static bool IsPermitted(IReadOnlyDictionary<string, IReadOnlyList<string>> permissions, string toolName, IReadOnlyList<string> roles) =>
        permissions.TryGetValue(toolName, out var allowedRoles) && roles.Any(r => allowedRoles.Contains(r, StringComparer.OrdinalIgnoreCase));

    private static ToolExecutionOutcome Denied(string tool, string code, string message) =>
        new(tool, ToolExecutionStatus.Denied, ToolResult.Fail(code, message), 0);

    private async Task LogAsync(ToolContext context, LlmToolCall call, ToolExecutionOutcome outcome, CancellationToken ct)
    {
        string? summary = null;
        try { summary = SensitiveDataMasker.Truncate(SensitiveDataMasker.Mask(JsonSerializer.Serialize(outcome.Result.Data)), 1000); }
        catch (NotSupportedException) { /* non-serializable payloads are not logged */ }

        db.ToolExecutionLogs.Add(new ToolExecutionLog
        {
            TenantId = context.TenantId,
            ConversationId = context.ConversationId,
            AgentKey = context.Agent.Key,
            ToolName = outcome.ToolName,
            ArgumentsMasked = SensitiveDataMasker.Truncate(SensitiveDataMasker.Mask(call.ArgumentsJson), 2000),
            ResultSummary = summary,
            Status = outcome.Status,
            ErrorCode = outcome.Result.ErrorCode,
            ErrorMessage = outcome.Result.Success ? null : SensitiveDataMasker.Truncate(outcome.Result.ErrorMessage, 500),
            DurationMs = outcome.DurationMs,
            CorrelationId = context.CorrelationId,
        });
        await db.SaveChangesAsync(ct);

        logger.LogInformation("Tool {Tool} for agent {Agent} finished with {Status} in {Duration} ms",
            outcome.ToolName, context.Agent.Key, outcome.Status, outcome.DurationMs);
    }
}
