namespace BookingAgent.Core.Common;

/// <summary>
/// Base class for failures that are safe to describe to the caller. The API maps them to typed
/// problem responses; anything that is NOT an AppException is treated as an unexpected 500.
/// </summary>
public abstract class AppException : Exception
{
    protected AppException(string code, string message, int statusCode) : base(message)
    {
        Code = code;
        StatusCode = statusCode;
    }

    public string Code { get; }
    public int StatusCode { get; }
}

public sealed class NotFoundException(string message) : AppException("NOT_FOUND", message, 404);

public sealed class ConflictException(string code, string message) : AppException(code, message, 409);

public sealed class RequestValidationException(string message) : AppException("VALIDATION_FAILED", message, 400);

/// <summary>The AI provider could not be reached or rejected the call.</summary>
public sealed class AiUnavailableException(string message, Exception? inner = null)
    : AppException("AI_UNAVAILABLE", message, 503)
{
    public Exception? InnerCause { get; } = inner;
}

/// <summary>
/// A business rule failed (slot taken, out of stock, date in the past...). The message is written for
/// end users and is also returned to the model as a tool error so it can explain and offer alternatives.
/// </summary>
public sealed class BusinessRuleException(string message) : AppException("BUSINESS_RULE", message, 422);

/// <summary>Raised by the persistence layer when a unique constraint is violated.</summary>
public sealed class DuplicateRecordException(Exception? inner = null)
    : Exception("A record with the same unique key already exists.", inner);

/// <summary>The caller is signed in but is not allowed to do this (for example, a patient using a doctor endpoint).</summary>
public sealed class ForbiddenException(string message) : AppException("FORBIDDEN", message, 403);

/// <summary>An existing booking would be left outside the doctor's new availability. Lists what is affected.</summary>
public sealed record AffectedAppointment(string Reference, DateTime Start);

public sealed class ScheduleConflictException(string message, IReadOnlyList<AffectedAppointment> affected)
    : AppException("SCHEDULE_HAS_BOOKINGS", message, 409)
{
    public IReadOnlyList<AffectedAppointment> Affected { get; } = affected;
}

/// <summary>Raised by the persistence layer when an optimistic-concurrency check fails (someone else saved first).</summary>
public sealed class ConcurrencyConflictException(Exception? inner = null)
    : Exception("The record was changed by someone else.", inner);
