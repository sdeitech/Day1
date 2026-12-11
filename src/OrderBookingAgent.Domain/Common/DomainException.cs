namespace OrderBookingAgent.Domain.Common;

/// <summary>
/// Raised when a domain invariant is violated (e.g. an illegal status transition or reserving more stock than available).
/// Carries a stable machine-readable <see cref="Code"/> so callers can map it to a deterministic error.
/// </summary>
public sealed class DomainException : Exception
{
    public DomainException(string code, string message) : base(message) => Code = code;

    public string Code { get; }
}
