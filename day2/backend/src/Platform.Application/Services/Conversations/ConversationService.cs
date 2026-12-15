using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Platform.Application.Abstractions.AI;
using Platform.Application.Abstractions.Persistence;
using Platform.Application.Abstractions.Security;
using Platform.Application.Configuration;
using Platform.Application.Conversations;
using Platform.Application.DTOs;
using Platform.Application.Services.Clinical;
using Platform.Application.Services.Logistics;
using Platform.Application.Validators;
using Platform.Domain.Agents;
using Platform.Domain.Common;
using Platform.Domain.Conversations;
using Platform.Shared.Primitives;

namespace Platform.Application.Services.Conversations;

/// <summary>
/// Multi-turn conversational form filling. Every turn is extracted only from the new user text,
/// merged into the persisted form, validated and then persisted. Confirmed values are never reset
/// and the assistant only asks for information that is still missing, uncertain or conflicting.
/// </summary>
public sealed class ConversationService
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private readonly IApplicationDbContext _db;
    private readonly IClinicalExtractionService _clinicalExtraction;
    private readonly ILogisticsExtractionService _logisticsExtraction;
    private readonly ClinicalRecordService _clinicalRecords;
    private readonly LogisticsBookingService _logisticsBookings;
    private readonly ICurrentUser _currentUser;
    private readonly AuditTrail _audit;
    private readonly ILLMProvider _llm;
    private readonly AIOptions _aiOptions;

    public ConversationService(IApplicationDbContext db, IClinicalExtractionService clinicalExtraction,
        ILogisticsExtractionService logisticsExtraction, ClinicalRecordService clinicalRecords,
        LogisticsBookingService logisticsBookings, ICurrentUser currentUser, AuditTrail audit, ILLMProvider llm,
        IOptions<AIOptions> aiOptions)
    {
        _db = db;
        _clinicalExtraction = clinicalExtraction;
        _logisticsExtraction = logisticsExtraction;
        _clinicalRecords = clinicalRecords;
        _logisticsBookings = logisticsBookings;
        _currentUser = currentUser;
        _audit = audit;
        _llm = llm;
        _aiOptions = aiOptions.Value;
    }

    public async Task<ConversationDto> CreateAsync(StartConversationRequest request,
        CancellationToken cancellationToken)
    {
        var workflow = ParseWorkflow(request.Workflow);
        var inputType = ParseInputType(request.InputType);
        var conversation = new Conversation(workflow, inputType, _currentUser.UserId)
        {
            CreatedBy = ActorKey
        };

        var execution = new WorkflowExecution(Hash(request.Text ?? conversation.Id.ToString()),
            request.Text?.Length ?? 0, inputType, _llm.IsMock, _currentUser.UserId, _currentUser.CorrelationId);
        execution.IdentifyIntent(workflow, "conversational_form_filling", _llm.IsMock);
        conversation.LinkExecution(execution.Id);

        _db.WorkflowExecutions.Add(execution);
        _db.Conversations.Add(conversation);
        conversation.AddMessage(new ConversationMessage(conversation.Id, ConversationRole.System,
            "Conversation started. I will ask only for information that is still missing.", 1, inputType,
            _llm.IsMock));

        _audit.Add("conversation.created", "Conversation", conversation.Id.ToString());
        await SaveAsync(cancellationToken);

        return string.IsNullOrWhiteSpace(request.Text)
            ? await GetAsync(conversation.Id, cancellationToken)
            : await ProcessMessageCoreAsync(conversation.Id,
                new ConversationMessageRequest(request.Text!, request.InputType), cancellationToken);
    }

    public async Task<ConversationDto> AddMessageAsync(Guid id, ConversationMessageRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Text) && (request.FieldOverrides is null ||
                                                        request.FieldOverrides.Count == 0))
        {
            throw new BusinessRuleException("empty_message", "Enter a message or edit a field before sending.");
        }

        if (!string.IsNullOrWhiteSpace(request.Text) && request.Text.Length > _aiOptions.MaxInputCharacters)
        {
            throw new BusinessRuleException("input_too_long",
                $"Input exceeds the configured limit of {_aiOptions.MaxInputCharacters} characters.");
        }

        return await ProcessMessageCoreAsync(id, request, cancellationToken);
    }

    public async Task<ConversationDto> UpdateFieldsAsync(Guid id, ConversationFieldsRequest request,
        CancellationToken cancellationToken)
    {
        var conversation = await GetTrackedAsync(id, cancellationToken);
        EnsureOpen(conversation);
        var states = LoadStates(conversation);
        var warnings = new List<string>();

        var updated = ConversationMerger.ApplyOverrides(conversation.Workflow, states, request.Fields, warnings);
        if (updated.Count == 0)
        {
            throw new BusinessRuleException("no_changes", "No valid fields were supplied.");
        }

        conversation.RevokeConfirmation();
        var summary = ConversationMerger.BuildSummary(conversation.Workflow, states);
        var complete = ConversationMerger.IsComplete(conversation.Workflow, states);
        var question = complete
            ? "Manual changes recorded. Review the summary and reply 'confirm' to proceed."
            : ConversationMerger.NextQuestion(conversation.Workflow, states) ??
              "Manual changes recorded. Please provide the remaining information.";
        var pendingPath = complete ? null : ConversationMerger.NextPendingPath(conversation.Workflow, states);
        var data = ConversationMerger.BuildData(conversation.Workflow, states);

        var sequence = conversation.Messages.Count + 1;
        var inputType = ParseInputType(request.InputType);
        conversation.AddMessage(new ConversationMessage(conversation.Id, ConversationRole.User,
            string.IsNullOrWhiteSpace(request.Reason)
                ? $"Manual edit of {updated.Count} field(s)."
                : $"Manual edit: {request.Reason}", sequence, inputType));

        var assistant = new ConversationMessage(conversation.Id, ConversationRole.Assistant, question,
            sequence + 1, inputType, false);
        assistant.AttachExtraction(JsonSerializer.Serialize(ConversationMerger.BuildPanel(conversation.Workflow,
            states)), updated, ConversationMerger.MissingRequired(conversation.Workflow, states), question);
        conversation.AddMessage(assistant);

        conversation.ApplyState(data.ToJsonString(), ConversationStateStore.Save(states),
            JsonSerializer.Serialize(warnings), complete ? ConversationStatus.AwaitingConfirmation
                : ConversationStatus.Active, pendingPath, question, summary, null);

        await UpdateExecutionAsync(conversation, complete, data.ToJsonString(), summary, question, cancellationToken);
        _audit.Add("conversation.fields_updated", "Conversation", conversation.Id.ToString());
        await SaveAsync(cancellationToken);

        return await GetAsync(id, cancellationToken);
    }

    public async Task<FinalizeConversationResponse> FinalizeAsync(Guid id, FinalizeConversationRequest request,
        CancellationToken cancellationToken)
    {
        var conversation = await GetTrackedAsync(id, cancellationToken);
        EnsureOpen(conversation);
        var states = LoadStates(conversation);

        if (!ConversationMerger.IsComplete(conversation.Workflow, states))
        {
            var missing = ConversationMerger.UnresolvedRequired(conversation.Workflow, states);
            throw new BusinessRuleException("missing_required_fields",
                "Complete all mandatory fields and resolve conflicts before saving.",
                missing.ToDictionary(path => path, _ => new[] { "This field is mandatory and must be confirmed." }));
        }

        if (!conversation.IsConfirmed && !request.Confirm)
        {
            throw new BusinessRuleException("confirmation_required",
                "Review the summary and confirm it before saving. No record has been created.");
        }

        if (!conversation.IsConfirmed)
        {
            ConversationMerger.ConfirmAll(conversation.Workflow, states);
            conversation.MarkConfirmed("User confirmed the summary during finalization.");
        }

        var dataNode = ConversationMerger.BuildData(conversation.Workflow, states);
        var rawInput = BuildRawInput(conversation);

        await using var transaction = await _db.BeginTransactionAsync(cancellationToken);
        try
        {
            Guid resultId;
            Guid rowVersion;
            string resultType;
            string resultStatus;

            if (conversation.Workflow == WorkflowType.Clinical)
            {
                var data = JsonSerializer.Deserialize<ClinicalExtractionData>(dataNode.ToJsonString(), JsonOptions)
                           ?? new ClinicalExtractionData();
                ValidateClinical(data);

                var created = await _clinicalRecords.CreateAsync(new CreateClinicalRecordRequest
                {
                    Data = data,
                    RawInput = rawInput,
                    Source = conversation.InputType,
                    AIProcessingLogId = conversation.LastAIProcessingLogId,
                    WorkflowExecutionId = conversation.WorkflowExecutionId,
                    ClientRequestId = request.ClientRequestId
                }, cancellationToken);

                if (created.Status == RecordStatus.Draft)
                {
                    created = await _clinicalRecords.SubmitAsync(created.Id,
                        new RowVersionRequest(created.RowVersion), cancellationToken);
                }

                resultId = created.Id;
                rowVersion = created.RowVersion;
                resultType = "clinical_record";
                resultStatus = created.Status.ToString();
            }
            else
            {
                var data = JsonSerializer.Deserialize<LogisticsExtractionData>(dataNode.ToJsonString(), JsonOptions)
                           ?? new LogisticsExtractionData();
                ValidateLogistics(data);

                var created = await _logisticsBookings.CreateAsync(new CreateLogisticsBookingRequest
                {
                    Data = data,
                    RawInput = rawInput,
                    Source = conversation.InputType,
                    AIProcessingLogId = conversation.LastAIProcessingLogId,
                    WorkflowExecutionId = conversation.WorkflowExecutionId,
                    ClientRequestId = request.ClientRequestId
                }, cancellationToken);

                if (created.Status == BookingStatus.Draft)
                {
                    created = await _logisticsBookings.SubmitAsync(created.Id,
                        new RowVersionRequest(created.RowVersion), cancellationToken);
                }

                resultId = created.Id;
                rowVersion = created.RowVersion;
                resultType = "logistics_booking";
                resultStatus = created.Status.ToString();
            }

            conversation.Complete(resultId, resultType);
            var sequence = conversation.Messages.Count + 1;
            var message = new ConversationMessage(conversation.Id, ConversationRole.Assistant,
                resultType == "clinical_record"
                    ? "Saved and submitted for clinician review. A clinician must approve the record before it is final."
                    : "Saved and submitted for operator confirmation. An operator must confirm the booking before it is final.",
                sequence, conversation.InputType, _llm.IsMock);
            conversation.AddMessage(message);

            _audit.Add("conversation.finalized", "Conversation", conversation.Id.ToString(),
                $"Created {resultType} {resultId}.");
            await SaveAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);

            return new FinalizeConversationResponse(conversation.Id, resultId, resultType, resultStatus,
                resultType == "clinical_record"
                    ? "Saved and submitted for clinician review. Human approval is still required."
                    : "Saved and submitted for operator confirmation. Human confirmation is still required.",
                rowVersion);
        }
        catch
        {
            await transaction.RollbackAsync(CancellationToken.None);
            throw;
        }
    }

    public async Task<ConversationDto> GetAsync(Guid id, CancellationToken cancellationToken)
    {
        var conversation = await _db.Conversations.AsNoTracking()
                               .Include(c => c.Messages)
                               .FirstOrDefaultAsync(c => c.Id == id, cancellationToken)
                           ?? throw new NotFoundException("Conversation", id);

        var states = LoadStates(conversation);
        return BuildDto(conversation, states, Array.Empty<string>());
    }

    public async Task<ConversationFormStateDto> GetFormStateAsync(Guid id, CancellationToken cancellationToken)
    {
        var conversation = await _db.Conversations.AsNoTracking()
                               .FirstOrDefaultAsync(c => c.Id == id, cancellationToken)
                           ?? throw new NotFoundException("Conversation", id);

        return BuildFormState(conversation, LoadStates(conversation), Array.Empty<string>());
    }

    public async Task<PagedResult<ConversationSummaryDto>> ListAsync(ConversationListQuery query,
        CancellationToken cancellationToken)
    {
        var page = Math.Max(1, query.Page);
        var pageSize = Math.Clamp(query.PageSize, 1, 100);
        var q = _db.Conversations.AsNoTracking().AsQueryable();

        if (!string.IsNullOrWhiteSpace(query.Workflow))
        {
            var workflow = ParseWorkflow(query.Workflow);
            q = q.Where(c => c.Workflow == workflow);
        }

        if (!string.IsNullOrWhiteSpace(query.Status) &&
            Enum.TryParse<ConversationStatus>(query.Status, true, out var status))
        {
            q = q.Where(c => c.Status == status);
        }

        var total = await q.CountAsync(cancellationToken);
        var items = await q.OrderByDescending(c => c.UpdatedAtUtc ?? c.CreatedAtUtc)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(c => new ConversationSummaryDto(c.Id, c.Workflow.ToString(), c.Status.ToString(),
                c.InputType.ToString().ToLowerInvariant(),
                c.Status == ConversationStatus.AwaitingConfirmation || c.Status == ConversationStatus.Completed,
                c.IsConfirmed, c.Summary ?? string.Empty, c.Messages.Count, c.ResultId, c.ResultType,
                c.CreatedAtUtc, c.UpdatedAtUtc ?? c.CreatedAtUtc))
            .ToListAsync(cancellationToken);

        return new PagedResult<ConversationSummaryDto>(items, page, pageSize, total);
    }

    public async Task<ConversationDto> CancelAsync(Guid id, string? reason, CancellationToken cancellationToken)
    {
        var conversation = await GetTrackedAsync(id, cancellationToken);
        if (conversation.Status == ConversationStatus.Completed)
        {
            throw new BusinessRuleException("conversation_completed",
                "A completed conversation cannot be cancelled.");
        }

        conversation.Cancel(reason ?? "Cancelled by the user.");
        conversation.AddMessage(new ConversationMessage(conversation.Id, ConversationRole.System,
            conversation.Summary ?? "Conversation cancelled.", conversation.Messages.Count + 1,
            conversation.InputType));
        _audit.Add("conversation.cancelled", "Conversation", conversation.Id.ToString());
        await SaveAsync(cancellationToken);
        return await GetAsync(id, cancellationToken);
    }

    private async Task<ConversationDto> ProcessMessageCoreAsync(Guid id, ConversationMessageRequest request,
        CancellationToken cancellationToken)
    {
        var conversation = await GetTrackedAsync(id, cancellationToken);
        EnsureOpen(conversation);

        var text = request.Text?.Trim() ?? string.Empty;
        var inputType = ParseInputType(request.InputType);
        var states = LoadStates(conversation);
        var warnings = new List<string>();
        var updated = new List<string>();

        var sequence = conversation.Messages.Count + 1;
        conversation.AddMessage(new ConversationMessage(conversation.Id, ConversationRole.User,
            string.IsNullOrWhiteSpace(text) ? "Manual field edit." : text, sequence, inputType));

        var correction = ConversationMerger.IsCorrection(text);
        if (correction)
        {
            conversation.RevokeConfirmation();
        }

        if (string.IsNullOrWhiteSpace(text) && request.FieldOverrides is { Count: > 0 })
        {
            var overrideUpdates = ConversationMerger.ApplyOverrides(conversation.Workflow, states,
                request.FieldOverrides, warnings);
            updated.AddRange(overrideUpdates);
            return await FinishTurnAsync(conversation, states, updated, warnings, null, cancellationToken);
        }

        var complete = ConversationMerger.IsComplete(conversation.Workflow, states);
        if (complete && request.FieldOverrides is null or { Count: 0 } &&
            conversation.Status == ConversationStatus.AwaitingConfirmation)
        {
            if (ConversationMerger.IsAffirmative(text))
            {
                ConversationMerger.ConfirmAll(conversation.Workflow, states);
                conversation.MarkConfirmed("User confirmed the summary in the conversation.");
                var summary = ConversationMerger.BuildSummary(conversation.Workflow, states);
                var data = ConversationMerger.BuildData(conversation.Workflow, states);
                var confirmationQuestion = "Confirmed. Finalize the record to save it for human review.";
                conversation.ApplyState(data.ToJsonString(), ConversationStateStore.Save(states),
                    JsonSerializer.Serialize(warnings), ConversationStatus.AwaitingConfirmation, null,
                    confirmationQuestion, summary, conversation.LastAIProcessingLogId);
                var assistant = new ConversationMessage(conversation.Id, ConversationRole.Assistant,
                    $"{confirmationQuestion} {summary}", sequence + 1, inputType, _llm.IsMock);
                assistant.AttachExtraction(JsonSerializer.Serialize(ConversationMerger.BuildPanel(
                    conversation.Workflow, states)), Array.Empty<string>(),
                    ConversationMerger.MissingRequired(conversation.Workflow, states), confirmationQuestion);
                conversation.AddMessage(assistant);
                await UpdateExecutionAsync(conversation, true, data.ToJsonString(), summary, confirmationQuestion,
                    cancellationToken);
                _audit.Add("conversation.confirmed", "Conversation", conversation.Id.ToString());
                await SaveAsync(cancellationToken);
                return await GetAsync(id, cancellationToken);
            }

            if (ConversationMerger.IsNegative(text))
            {
                conversation.RevokeConfirmation();
                var summary = ConversationMerger.BuildSummary(conversation.Workflow, states);
                var changeQuestion = "What would you like to change? Tell me the corrected value.";
                var data = ConversationMerger.BuildData(conversation.Workflow, states);
                conversation.ApplyState(data.ToJsonString(), ConversationStateStore.Save(states),
                    JsonSerializer.Serialize(warnings), ConversationStatus.AwaitingConfirmation, null,
                    changeQuestion, summary, conversation.LastAIProcessingLogId);
                conversation.AddMessage(new ConversationMessage(conversation.Id, ConversationRole.Assistant,
                    changeQuestion, sequence + 1, inputType, _llm.IsMock));
                await UpdateExecutionAsync(conversation, true, data.ToJsonString(), summary, changeQuestion,
                    cancellationToken);
                await SaveAsync(cancellationToken);
                return await GetAsync(id, cancellationToken);
            }
        }

        ExtractionView? extraction = null;
        ExternalServiceException? extractionFailure = null;
        if (!string.IsNullOrWhiteSpace(text))
        {
            try
            {
                extraction = await ExtractAsync(conversation.Workflow, text, inputType, cancellationToken);
            }
            catch (ExternalServiceException ex)
            {
                extractionFailure = ex;
                warnings.Add(ex.Message);
            }
        }

        if (extraction is not null)
        {
            updated.AddRange(ConversationMerger.ApplyExtraction(conversation.Workflow, states,
                extraction.Fields, text, correction, warnings));
            warnings.AddRange(extraction.Warnings);
        }

        var pendingPath = conversation.PendingFieldPath;
        if (!string.IsNullOrWhiteSpace(pendingPath) &&
            states.TryGetValue(pendingPath, out var pendingState) &&
            (pendingState.Value is null || pendingState.Status is "uncertain" or "conflict") &&
            ConversationMerger.TryApplyDirectAnswer(conversation.Workflow, states, pendingPath, text, correction))
        {
            updated.Add(pendingPath);
            pendingState.ConflictMessage = null;
        }

        if (request.FieldOverrides is { Count: > 0 })
        {
            updated.AddRange(ConversationMerger.ApplyOverrides(conversation.Workflow, states,
                request.FieldOverrides, warnings));
        }

        var anyApplied = updated.Count > 0;
        if (extractionFailure is not null && !anyApplied)
        {
            throw extractionFailure;
        }

        return await FinishTurnAsync(conversation, states, updated, warnings, extraction, cancellationToken);
    }

    private async Task<ConversationDto> FinishTurnAsync(Conversation conversation,
        Dictionary<string, ConversationFieldState> states, IReadOnlyList<string> updated, List<string> warnings,
        ExtractionView? extraction, CancellationToken cancellationToken)
    {
        ConversationStateStore.EnsureAll(conversation.Workflow, states);
        var complete = ConversationMerger.IsComplete(conversation.Workflow, states);
        if (!complete)
        {
            conversation.RevokeConfirmation();
        }

        var summary = ConversationMerger.BuildSummary(conversation.Workflow, states);
        var question = complete
            ? conversation.IsConfirmed
                ? "Confirmed. Finalize the record to save it for human review."
                : "All mandatory information is present. Review the summary and reply 'confirm' to proceed."
            : ConversationMerger.NextQuestion(conversation.Workflow, states) ??
              "Please provide the remaining information.";

        var pendingPath = complete ? null : ConversationMerger.NextPendingPath(conversation.Workflow, states);
        var data = ConversationMerger.BuildData(conversation.Workflow, states);
        var panel = ConversationMerger.BuildPanel(conversation.Workflow, states);
        warnings = warnings.Where(w => !string.IsNullOrWhiteSpace(w)).Distinct().ToList();

        conversation.ApplyState(data.ToJsonString(), ConversationStateStore.Save(states),
            JsonSerializer.Serialize(warnings), complete ? ConversationStatus.AwaitingConfirmation
                : ConversationStatus.Active, pendingPath, question, summary, extraction?.LogId);

        var assistantContent = complete
            ? (conversation.IsConfirmed
                ? $"Confirmed. {summary} Finalize the record to save it for human review."
                : $"{summary} Reply 'confirm' to proceed, or tell me what to change.")
            : question;

        var assistant = new ConversationMessage(conversation.Id, ConversationRole.Assistant,
            assistantContent, conversation.Messages.Count + 1, conversation.InputType,
            extraction?.IsMock ?? _llm.IsMock);
        assistant.AttachExtraction(JsonSerializer.Serialize(panel), updated,
            ConversationMerger.MissingRequired(conversation.Workflow, states), question);
        conversation.AddMessage(assistant);

        await UpdateExecutionAsync(conversation, complete, data.ToJsonString(), summary, question,
            cancellationToken);
        _audit.Add("conversation.message", "Conversation", conversation.Id.ToString());
        await SaveAsync(cancellationToken);

        var saved = await GetAsync(conversation.Id, cancellationToken);
        return saved with { FormState = saved.FormState with { RecentlyUpdatedFields = updated } };
    }

    private async Task<ExtractionView> ExtractAsync(WorkflowType workflow, string text, InputSource inputType,
        CancellationToken cancellationToken)
    {
        if (workflow == WorkflowType.Clinical)
        {
            var result = await _clinicalExtraction.ExtractAsync(text, inputType, cancellationToken);
            return new ExtractionView(result.StructuredFields, result.ProcessingLogId, result.IsMock,
                result.Warnings);
        }

        var logistics = await _logisticsExtraction.ExtractAsync(text, inputType, cancellationToken);
        return new ExtractionView(logistics.StructuredFields, logistics.ProcessingLogId, logistics.IsMock,
            logistics.Warnings);
    }

    private async Task UpdateExecutionAsync(Conversation conversation, bool complete, string dataJson,
        string summary, string question, CancellationToken cancellationToken)
    {
        if (!conversation.WorkflowExecutionId.HasValue)
        {
            return;
        }

        var execution = await _db.WorkflowExecutions.FirstOrDefaultAsync(
            e => e.Id == conversation.WorkflowExecutionId.Value, cancellationToken);
        if (execution is null)
        {
            return;
        }

        execution.SetMock(_llm.IsMock);
        execution.SetStatus(WorkflowStatus.Processing);
        if (complete)
        {
            execution.Succeed(dataJson, summary);
        }
        else
        {
            execution.Clarify(question);
        }
    }

    private ConversationDto BuildDto(Conversation conversation, Dictionary<string, ConversationFieldState> states,
        IReadOnlyList<string> recentlyUpdated)
    {
        var formState = BuildFormState(conversation, states, recentlyUpdated);
        var messages = conversation.Messages
            .OrderBy(m => m.Sequence)
            .Select(m => new ConversationMessageDto(m.Id, m.Role.ToString().ToLowerInvariant(), m.Content,
                m.InputType?.ToString().ToLowerInvariant(), m.IsMock, DeserializeList(m.UpdatedFieldsJson),
                DeserializeList(m.MissingFieldsJson), m.Question, m.ExtractionJson, m.CreatedAtUtc))
            .ToList();

        return new ConversationDto(conversation.Id, conversation.Workflow.ToString().ToLowerInvariant(),
            conversation.Status.ToString(), conversation.InputType.ToString().ToLowerInvariant(), _llm.IsMock,
            formState.IsComplete, conversation.IsConfirmed, true, formState.PendingQuestion,
            formState.PendingFieldPath, formState.Summary, formState, messages,
            conversation.WorkflowExecutionId, conversation.ResultId, conversation.ResultType,
            conversation.CreatedAtUtc, conversation.UpdatedAtUtc ?? conversation.CreatedAtUtc,
            conversation.CompletedAtUtc);
    }

    private ConversationFormStateDto BuildFormState(Conversation conversation,
        Dictionary<string, ConversationFieldState> states, IReadOnlyList<string> recentlyUpdated)
    {
        ConversationStateStore.EnsureAll(conversation.Workflow, states);
        var complete = ConversationMerger.IsComplete(conversation.Workflow, states);
        var missing = ConversationFieldCatalog.For(conversation.Workflow)
            .Where(f => !states.TryGetValue(f.Path, out var state) || IsEmpty(state.Value))
            .Select(f => f.Path)
            .Concat(ConversationMerger.MedicationGaps(states))
            .ToList();

        return new ConversationFormStateDto(
            conversation.Workflow.ToString().ToLowerInvariant(),
            ConversationMerger.BuildData(conversation.Workflow, states),
            ConversationMerger.BuildPanel(conversation.Workflow, states),
            ConversationMerger.BuildFields(conversation.Workflow, states),
            missing,
            ConversationMerger.UncertainFields(conversation.Workflow, states),
            ConversationMerger.ConflictingFields(conversation.Workflow, states),
            DeserializeList(conversation.WarningsJson),
            recentlyUpdated,
            conversation.PendingQuestion,
            conversation.PendingFieldPath,
            complete,
            conversation.IsConfirmed,
            true,
            conversation.Summary ?? ConversationMerger.BuildSummary(conversation.Workflow, states));
    }

    private Dictionary<string, ConversationFieldState> LoadStates(Conversation conversation)
    {
        var states = ConversationStateStore.Load(conversation.FieldStateJson);
        ConversationStateStore.EnsureAll(conversation.Workflow, states);
        return states;
    }

    private async Task<Conversation> GetTrackedAsync(Guid id, CancellationToken cancellationToken) =>
        await _db.Conversations.Include(c => c.Messages).FirstOrDefaultAsync(c => c.Id == id, cancellationToken)
        ?? throw new NotFoundException("Conversation", id);

    private static void EnsureOpen(Conversation conversation)
    {
        if (conversation.Status is ConversationStatus.Completed or ConversationStatus.Cancelled)
        {
            throw new BusinessRuleException("conversation_closed",
                "This conversation is closed. Start a new conversation to continue.");
        }
    }

    private async Task SaveAsync(CancellationToken cancellationToken)
    {
        try
        {
            await _db.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateConcurrencyException)
        {
            throw new ConflictException(
                "The conversation was updated by another request. Reload it and send your message again.");
        }
    }

    private static WorkflowType ParseWorkflow(string? value) => value?.Trim().ToLowerInvariant() switch
    {
        "clinical" => WorkflowType.Clinical,
        "logistics" => WorkflowType.Logistics,
        _ => throw new BusinessRuleException("invalid_workflow",
            "Workflow must be clinical or logistics.")
    };

    private static InputSource ParseInputType(string? value) => value?.Trim().ToLowerInvariant() switch
    {
        "voice" => InputSource.Voice,
        "upload" => InputSource.Upload,
        _ => InputSource.Text
    };

    private static string BuildRawInput(Conversation conversation)
    {
        var text = string.Join("\n", conversation.Messages
            .Where(m => m.Role == ConversationRole.User)
            .OrderBy(m => m.Sequence)
            .Select(m => m.Content)
            .Where(c => !string.IsNullOrWhiteSpace(c)));

        return text.Length <= 20000 ? text : text[^20000..];
    }

    private static void ValidateClinical(ClinicalExtractionData data)
    {
        var result = new ClinicalDataValidator().Validate(data);
        if (!result.IsValid)
        {
            throw new BusinessRuleException("invalid_clinical_data",
                "The clinical data failed validation and was not saved.",
                result.Errors.GroupBy(e => e.PropertyName)
                    .ToDictionary(g => g.Key, g => g.Select(e => e.ErrorMessage).ToArray()));
        }
    }

    private static void ValidateLogistics(LogisticsExtractionData data)
    {
        var result = new LogisticsDataValidator().Validate(data);
        if (!result.IsValid)
        {
            throw new BusinessRuleException("invalid_logistics_data",
                "The booking data failed validation and was not saved.",
                result.Errors.GroupBy(e => e.PropertyName)
                    .ToDictionary(g => g.Key, g => g.Select(e => e.ErrorMessage).ToArray()));
        }
    }

    private static IReadOnlyList<string> DeserializeList(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return Array.Empty<string>();
        }

        try
        {
            return JsonSerializer.Deserialize<List<string>>(json) ?? (IReadOnlyList<string>)Array.Empty<string>();
        }
        catch (JsonException)
        {
            return Array.Empty<string>();
        }
    }

    private static bool IsEmpty(System.Text.Json.Nodes.JsonNode? node)
    {
        if (node is null)
        {
            return true;
        }

        if (node is System.Text.Json.Nodes.JsonArray array)
        {
            return array.Count == 0;
        }

        return string.IsNullOrWhiteSpace(ConversationFieldCatalog.AsString(node));
    }

    private static string Hash(string input) =>
        Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
            System.Text.Encoding.UTF8.GetBytes(input))).ToLowerInvariant();

    private string? ActorKey => _currentUser.UserId?.ToString();

    private sealed record ExtractionView(IReadOnlyDictionary<string, StructuredFieldDto> Fields, Guid LogId,
        bool IsMock, IReadOnlyList<string> Warnings);
}
