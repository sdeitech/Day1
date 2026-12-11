using Agent.Domain.Enums;

namespace Agent.Domain.Exceptions;

public class DomainException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}

public sealed class WorkflowTransitionException(WorkflowState from, WorkflowState to)
    : DomainException("workflow_transition_denied", $"Workflow cannot move from {from} to {to}.")
{
    public WorkflowState From { get; } = from;
    public WorkflowState To { get; } = to;
}

public sealed class NotFoundException(string entity, string id)
    : DomainException("not_found", $"{entity} '{id}' was not found.");

public sealed class ForbiddenException(string message) : DomainException("forbidden", message);

public sealed class ConflictException(string message) : DomainException("conflict", message);

public sealed class ValidationException(string message) : DomainException("validation_failed", message);
