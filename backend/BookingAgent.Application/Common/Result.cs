namespace BookingAgent.Application.Common;

public static class ErrorCodes
{
    public const string ValidationFailed = "VALIDATION_FAILED";
    public const string NotFound = "NOT_FOUND";
    public const string Forbidden = "FORBIDDEN";
    public const string Conflict = "CONFLICT";
    public const string Unavailable = "UNAVAILABLE";
    public const string Duplicate = "DUPLICATE";
    public const string PaymentFailed = "PAYMENT_FAILED";
    public const string NotConfirmed = "NOT_CONFIRMED";
    public const string Expired = "EXPIRED";
    public const string Unauthorized = "UNAUTHORIZED";
}

/// <summary>A single business-rule problem, safe to show to the end user.</summary>
public sealed record ValidationIssue(string Code, string Field, string Message);

public sealed class OperationError
{
    public string Code { get; init; } = ErrorCodes.ValidationFailed;
    public string Message { get; init; } = string.Empty;
    public IReadOnlyList<ValidationIssue> Issues { get; init; } = Array.Empty<ValidationIssue>();
}

public sealed class Result<T>
{
    public bool IsSuccess { get; private init; }
    public T? Value { get; private init; }
    public OperationError? Error { get; private init; }

    public static Result<T> Ok(T value) => new() { IsSuccess = true, Value = value };

    public static Result<T> Fail(string code, string message, IEnumerable<ValidationIssue>? issues = null) =>
        new() { Error = new OperationError { Code = code, Message = message, Issues = issues?.ToList() ?? new() } };

    public static Result<T> Invalid(IEnumerable<ValidationIssue> issues)
    {
        var list = issues.ToList();
        return Fail(ErrorCodes.ValidationFailed, list.FirstOrDefault()?.Message ?? "The request is not valid.", list);
    }

    public static Result<T> From(OperationError error) => new() { Error = error };
}
