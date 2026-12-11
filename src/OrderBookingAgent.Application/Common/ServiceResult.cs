namespace OrderBookingAgent.Application.Common;

public sealed record ServiceError(string Code, string Message, IReadOnlyList<string>? Details = null);

/// <summary>
/// Explicit success/failure result used by every deterministic business service.
/// Services never throw for expected business failures; they return a coded error instead.
/// </summary>
public sealed class ServiceResult<T>
{
    private ServiceResult(bool succeeded, T? data, ServiceError? error)
    {
        Succeeded = succeeded;
        Data = data;
        Error = error;
    }

    public bool Succeeded { get; }
    public T? Data { get; }
    public ServiceError? Error { get; }

    public static ServiceResult<T> Success(T data) => new(true, data, null);

    public static ServiceResult<T> Failure(string code, string message, IReadOnlyList<string>? details = null) =>
        new(false, default, new ServiceError(code, message, details));

    public static ServiceResult<T> Failure(ServiceError error) => new(false, default, error);

    /// <summary>Failure that still carries data (e.g. a re-priced summary after a price change).</summary>
    public static ServiceResult<T> Failure(ServiceError error, T data) => new(false, data, error);
}
