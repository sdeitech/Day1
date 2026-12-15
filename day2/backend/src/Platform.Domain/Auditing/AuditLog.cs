using Platform.Shared.Primitives;

namespace Platform.Domain.Auditing;

/// <summary>Immutable audit trail for security and clinical/review actions. Never contains request bodies.</summary>
public sealed class AuditLog : Entity
{
    private AuditLog()
    {
    }

    public AuditLog(string action, string entityType, string? entityId, Guid? userId, string? details,
        string? correlationId, string? ipAddress)
    {
        Action = Guard.NotBlank(action, nameof(action));
        EntityType = Guard.NotBlank(entityType, nameof(entityType));
        EntityId = entityId;
        UserId = userId;
        Details = details;
        CorrelationId = correlationId;
        IpAddress = ipAddress;
        CreatedAtUtc = DateTime.UtcNow;
    }

    public string Action { get; private set; } = string.Empty;
    public string EntityType { get; private set; } = string.Empty;
    public string? EntityId { get; private set; }
    public Guid? UserId { get; private set; }
    public string? Details { get; private set; }
    public string? CorrelationId { get; private set; }
    public string? IpAddress { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }
}
