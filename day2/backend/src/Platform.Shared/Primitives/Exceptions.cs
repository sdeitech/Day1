namespace Platform.Shared.Primitives;

/// <summary>Base type for expected business failures. Never carries stack traces to API responses.</summary>
public abstract class AppException : Exception
{
    protected AppException(string code, string message) : base(message)
    {
        Code = code;
    }

    public string Code { get; }
}

public sealed class NotFoundException : AppException
{
    public NotFoundException(string entity, object id)
        : base("not_found", $"{entity} '{id}' was not found.")
    {
    }

    public NotFoundException(string message) : base("not_found", message)
    {
    }
}

public sealed class BusinessRuleException : AppException
{
    public BusinessRuleException(string code, string message, IDictionary<string, string[]>? errors = null)
        : base(code, message)
    {
        Errors = errors ?? new Dictionary<string, string[]>();
    }

    public IDictionary<string, string[]> Errors { get; }
}

public sealed class ForbiddenException : AppException
{
    public ForbiddenException(string message) : base("forbidden", message)
    {
    }
}

public sealed class UnauthorizedException : AppException
{
    public UnauthorizedException(string message) : base("unauthorized", message)
    {
    }
}

public sealed class ConflictException : AppException
{
    public ConflictException(string message) : base("conflict", message)
    {
    }
}

public sealed class ExternalServiceException : AppException
{
    public ExternalServiceException(string code, string message, bool isTransient = false)
        : base(code, message)
    {
        IsTransient = isTransient;
    }

    public bool IsTransient { get; }
}
