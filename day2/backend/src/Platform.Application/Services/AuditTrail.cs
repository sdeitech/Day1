using Platform.Application.Abstractions.Persistence;
using Platform.Application.Abstractions.Security;
using Platform.Domain.Auditing;

namespace Platform.Application.Services;

/// <summary>Adds audit entries to the current unit of work. Callers save within their transaction.</summary>
public sealed class AuditTrail
{
    private readonly IApplicationDbContext _db;
    private readonly ICurrentUser _currentUser;

    public AuditTrail(IApplicationDbContext db, ICurrentUser currentUser)
    {
        _db = db;
        _currentUser = currentUser;
    }

    public void Add(string action, string entityType, string? entityId, string? details = null)
    {
        _db.AuditLogs.Add(new AuditLog(action, entityType, entityId, _currentUser.UserId, details,
            _currentUser.CorrelationId, _currentUser.IpAddress));
    }
}
