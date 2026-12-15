using System.Text.Json.Nodes;

namespace Platform.Application.DTOs;

public sealed record StartConversationRequest(string Workflow, string? Text = null, string? InputType = null);

public sealed record ConversationMessageRequest(
    string Text,
    string? InputType = null,
    IReadOnlyDictionary<string, string?>? FieldOverrides = null);

public sealed record ConversationFieldsRequest(
    IReadOnlyDictionary<string, string?> Fields,
    string? Reason = null,
    string? InputType = null);

public sealed record FinalizeConversationRequest(bool Confirm, string? ClientRequestId = null);

public sealed record ConversationMessageDto(
    Guid Id,
    string Role,
    string Content,
    string? InputType,
    bool IsMock,
    IReadOnlyList<string> UpdatedFields,
    IReadOnlyList<string> MissingFields,
    string? Question,
    string? ExtractionJson,
    DateTime CreatedAtUtc);

/// <summary>
/// Per-field state exposed to the UI. The status is one of: extracted, user_confirmed, missing,
/// uncertain or conflict. Source is the exact supporting text, never a generated explanation.
/// </summary>
public sealed record ConversationFieldDto(
    string Path,
    string Label,
    JsonNode? Value,
    string Status,
    string? Source,
    double? Confidence,
    bool Required);

/// <summary>
/// The single source of truth for the conversation form. Data, Json and Fields are always derived
/// from the same persisted field state, so the visible JSON cannot drift from the form.
/// </summary>
public sealed record ConversationFormStateDto(
    string Workflow,
    JsonNode Data,
    IReadOnlyDictionary<string, StructuredFieldDto> Json,
    IReadOnlyList<ConversationFieldDto> Fields,
    IReadOnlyList<string> MissingFields,
    IReadOnlyList<string> UncertainFields,
    IReadOnlyList<string> ConflictingFields,
    IReadOnlyList<string> Warnings,
    IReadOnlyList<string> RecentlyUpdatedFields,
    string? PendingQuestion,
    string? PendingFieldPath,
    bool IsComplete,
    bool IsConfirmed,
    bool RequiresHumanApproval,
    string Summary);

public sealed record ConversationDto(
    Guid Id,
    string Workflow,
    string Status,
    string InputType,
    bool IsMock,
    bool IsComplete,
    bool IsConfirmed,
    bool RequiresHumanApproval,
    string? PendingQuestion,
    string? PendingFieldPath,
    string Summary,
    ConversationFormStateDto FormState,
    IReadOnlyList<ConversationMessageDto> Messages,
    Guid? WorkflowExecutionId,
    Guid? ResultId,
    string? ResultType,
    DateTime CreatedAtUtc,
    DateTime UpdatedAtUtc,
    DateTime? CompletedAtUtc);

public sealed record FinalizeConversationResponse(
    Guid ConversationId,
    Guid ResultId,
    string ResultType,
    string Status,
    string Message,
    Guid RowVersion);

public sealed record ConversationSummaryDto(
    Guid Id,
    string Workflow,
    string Status,
    string InputType,
    bool IsComplete,
    bool IsConfirmed,
    string Summary,
    int MessageCount,
    Guid? ResultId,
    string? ResultType,
    DateTime CreatedAtUtc,
    DateTime UpdatedAtUtc);

public sealed record ConversationListQuery(
    int Page = 1,
    int PageSize = 20,
    string? Workflow = null,
    string? Status = null);
