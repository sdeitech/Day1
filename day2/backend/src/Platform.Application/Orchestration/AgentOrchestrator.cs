using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Platform.Application.Abstractions.Agents;
using Platform.Application.Abstractions.Persistence;
using Platform.Application.Abstractions.Security;
using Platform.Application.Agents;
using Platform.Application.Configuration;
using Platform.Application.DTOs;
using Platform.Application.Services;
using Platform.Domain.Agents;
using Platform.Domain.Common;
using Platform.Shared.Primitives;

namespace Platform.Application.Orchestration;

/// <summary>
/// Coordinates the specialised agents. It contains no clinical or logistics rules: routing, state
/// transitions and audit only. Human approval is always required before records are finalized.
/// </summary>
public sealed class AgentOrchestrator : IAgentOrchestrator
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) }
    };

    private readonly IApplicationDbContext _db;
    private readonly IAgentRegistry _agents;
    private readonly IToolRegistry _tools;
    private readonly ICurrentUser _currentUser;
    private readonly AuditTrail _audit;
    private readonly AIOptions _aiOptions;

    public AgentOrchestrator(IApplicationDbContext db, IAgentRegistry agents, IToolRegistry tools,
        ICurrentUser currentUser, AuditTrail audit, IOptions<AIOptions> aiOptions)
    {
        _db = db;
        _agents = agents;
        _tools = tools;
        _currentUser = currentUser;
        _audit = audit;
        _aiOptions = aiOptions.Value;
    }

    public async Task<AgentExecutionDto> ExecuteAsync(AgentExecutionRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Text))
        {
            throw new BusinessRuleException("empty_input", "Provide text or a reviewed transcription.");
        }

        if (request.Text.Length > _aiOptions.MaxInputCharacters)
        {
            throw new BusinessRuleException("input_too_long",
                $"Input exceeds the configured limit of {_aiOptions.MaxInputCharacters} characters.");
        }

        var inputType = ParseInputType(request.InputType);
        var execution = new WorkflowExecution(Hash(request.Text), request.Text.Length, inputType, false,
            _currentUser.UserId, _currentUser.CorrelationId);
        _db.WorkflowExecutions.Add(execution);
        await _db.SaveChangesAsync(cancellationToken);
        _audit.Add("agent.execution.started", "WorkflowExecution", execution.Id.ToString());

        var context = new AgentContext
        {
            ExecutionId = execution.Id,
            Input = request.Text,
            InputType = inputType,
            RequestedWorkflow = request.Workflow
        };

        try
        {
            var intentResult = await RunAsync(_agents.IntentDetection, context, execution, cancellationToken);
            if (intentResult.Output is not IntentResult intent)
            {
                throw new ExternalServiceException("intent_failed", "Intent detection returned no decision.");
            }

            if (intent.RequiresClarification || intent.Workflow is null)
            {
                execution.Clarify(intent.Question ?? "Please clarify which workflow this request belongs to.");
                await _db.SaveChangesAsync(cancellationToken);
                _audit.Add("agent.execution.clarification", "WorkflowExecution", execution.Id.ToString());
                return await BuildDtoAsync(execution, null, context, cancellationToken);
            }

            execution.IdentifyIntent(intent.Workflow.Value, intent.Intent, intent.IsMock);
            await _db.SaveChangesAsync(cancellationToken);

            execution.SetStatus(WorkflowStatus.Processing);
            await _db.SaveChangesAsync(cancellationToken);

            var extraction = await RunAsync(_agents.ExtractionFor(intent.Workflow.Value), context, execution,
                cancellationToken);
            if (extraction.Status != AgentRunStatus.Completed || context.Extraction is null)
            {
                throw new ExternalServiceException("extraction_failed", "The extraction agent did not produce a result.");
            }

            execution.SetMock(context.IsMock);
            execution.SetStatus(WorkflowStatus.Extracted);
            await _db.SaveChangesAsync(cancellationToken);

            execution.SetStatus(WorkflowStatus.Validating);
            await _db.SaveChangesAsync(cancellationToken);
            await RunAsync(_agents.Validation, context, execution, cancellationToken);
            await RunAsync(_agents.Review, context, execution, cancellationToken);

            execution.SetMock(context.IsMock);
            execution.Succeed(JsonSerializer.Serialize(context.Extraction, JsonOptions),
                context.Summary ?? "Extraction complete. Human review is required.");
            await _db.SaveChangesAsync(cancellationToken);
            _audit.Add("agent.execution.completed", "WorkflowExecution", execution.Id.ToString());

            return await BuildDtoAsync(execution, context.Extraction, context, cancellationToken);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            var safe = SafeMessage(ex);
            var code = ex is AppException app ? app.Code : "agent_execution_failed";
            execution.Fail(code, safe);
            await _db.SaveChangesAsync(CancellationToken.None);
            _audit.Add("agent.execution.failed", "WorkflowExecution", execution.Id.ToString(), code);
            return await BuildDtoAsync(execution, null, context, cancellationToken);
        }
    }

    public async Task<AgentExecutionDto> GetAsync(Guid id, CancellationToken cancellationToken)
    {
        var execution = await _db.WorkflowExecutions.AsNoTracking()
                            .Include(e => e.AgentLogs)
                            .FirstOrDefaultAsync(e => e.Id == id, cancellationToken)
                        ?? throw new NotFoundException("WorkflowExecution", id);

        var extraction = DeserializeResult(execution);
        return await BuildDtoAsync(execution, extraction, null, cancellationToken);
    }

    public async Task<PagedResult<AgentExecutionSummaryDto>> ListAsync(AgentListQuery query,
        CancellationToken cancellationToken)
    {
        var page = Math.Max(1, query.Page);
        var pageSize = Math.Clamp(query.PageSize, 1, 100);
        var q = _db.WorkflowExecutions.AsNoTracking().AsQueryable();

        if (query.Workflow.HasValue)
        {
            q = q.Where(e => e.Workflow == query.Workflow.Value);
        }

        if (query.Status.HasValue)
        {
            q = q.Where(e => e.Status == query.Status.Value);
        }

        var total = await q.CountAsync(cancellationToken);
        var items = await q.OrderByDescending(e => e.StartedAtUtc)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(e => new AgentExecutionSummaryDto(e.Id, e.Workflow.ToString(), e.Intent, e.Status.ToString(),
                e.IsMock, e.Summary, e.StartedAtUtc, e.CompletedAtUtc))
            .ToListAsync(cancellationToken);

        return new PagedResult<AgentExecutionSummaryDto>(items, page, pageSize, total);
    }

    public IReadOnlyList<AgentDefinitionDto> GetDefinitions() => _agents.Describe();

    public IReadOnlyList<ToolDefinitionDto> GetTools() =>
        _tools.Definitions.Select(t => new ToolDefinitionDto(t.Name, t.Description)).ToList();

    private async Task<AgentResult> RunAsync(IAgent agent, AgentContext context, WorkflowExecution execution,
        CancellationToken cancellationToken)
    {
        var log = new AgentExecutionLog(execution.Id, agent.Name, execution.AgentLogs.Count + 1);
        execution.AgentLogs.Add(log);
        log.Start();
        await _db.SaveChangesAsync(cancellationToken);

        try
        {
            var result = await agent.ExecuteAsync(context, cancellationToken);
            if (result.Status == AgentRunStatus.Completed)
            {
                log.Complete(result.Detail);
            }
            else
            {
                log.Fail(result.Detail);
            }

            await _db.SaveChangesAsync(cancellationToken);
            return result;
        }
        catch (Exception)
        {
            log.Fail("Agent failed. Details were recorded in the AI processing log.");
            await _db.SaveChangesAsync(CancellationToken.None);
            throw;
        }
    }

    private async Task<AgentExecutionDto> BuildDtoAsync(WorkflowExecution execution, object? extraction,
        AgentContext? context, CancellationToken cancellationToken)
    {
        var agentLogs = execution.AgentLogs.Count > 0
            ? execution.AgentLogs
            : await _db.AgentExecutionLogs.AsNoTracking()
                .Where(l => l.WorkflowExecutionId == execution.Id)
                .ToListAsync(cancellationToken);

        var toolLogs = await _db.ToolExecutionLogs.AsNoTracking()
            .Where(t => t.WorkflowExecutionId == execution.Id)
            .OrderBy(t => t.StartedAtUtc)
            .ToListAsync(cancellationToken);

        var questions = context?.ClarificationQuestions.Count > 0
            ? context.ClarificationQuestions
            : ReviewAgent.BuildQuestions(extraction).ToList();

        IReadOnlyList<string> warnings = context is not null
            ? context.Warnings.Distinct().ToList()
            : extraction switch
            {
                ExtractionResponse<ClinicalExtractionData> clinical => clinical.Warnings,
                ExtractionResponse<LogisticsExtractionData> logistics => logistics.Warnings,
                _ => Array.Empty<string>()
            };

        return new AgentExecutionDto(
            execution.Id,
            execution.Workflow?.ToString(),
            execution.Intent,
            execution.InputType.ToString().ToLowerInvariant(),
            execution.Status.ToString(),
            execution.RequiresHumanApproval,
            execution.IsMock,
            execution.Summary,
            questions,
            warnings,
            extraction,
            execution.ErrorMessage,
            agentLogs.OrderBy(l => l.Sequence).Select(l => new AgentTraceDto(l.AgentName, l.Status.ToString(),
                l.Detail, l.StartedAtUtc, l.CompletedAtUtc, DurationMs(l.StartedAtUtc, l.CompletedAtUtc))).ToList(),
            toolLogs.Select(t => new ToolTraceDto(t.ToolName, t.Status.ToString(), t.ArgumentsSummary,
                t.ResultSummary, t.StartedAtUtc, t.CompletedAtUtc,
                DurationMs(t.StartedAtUtc, t.CompletedAtUtc))).ToList(),
            execution.StartedAtUtc,
            execution.CompletedAtUtc);
    }

    private object? DeserializeResult(WorkflowExecution execution)
    {
        if (string.IsNullOrWhiteSpace(execution.ResultJson) || !execution.Workflow.HasValue)
        {
            return null;
        }

        return execution.Workflow.Value switch
        {
            WorkflowType.Clinical => JsonSerializer.Deserialize<DTOs.ExtractionResponse<DTOs.ClinicalExtractionData>>(
                execution.ResultJson, JsonOptions),
            WorkflowType.Logistics => JsonSerializer.Deserialize<DTOs.ExtractionResponse<DTOs.LogisticsExtractionData>>(
                execution.ResultJson, JsonOptions),
            _ => null
        };
    }

    private static int DurationMs(DateTime start, DateTime? end) =>
        end.HasValue ? Math.Max(0, (int)(end.Value - start).TotalMilliseconds) : 0;

    private static string Hash(string input) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(input))).ToLowerInvariant();

    private static InputSource ParseInputType(string? value) => value?.Trim().ToLowerInvariant() switch
    {
        "voice" => InputSource.Voice,
        "upload" => InputSource.Upload,
        _ => InputSource.Text
    };

    private static string SafeMessage(Exception ex)
    {
        var message = ex is AppException app
            ? app.Message
            : "Agent execution failed. Check the AI provider configuration and server logs.";
        return message.Length > 300 ? message[..300] : message;
    }
}
