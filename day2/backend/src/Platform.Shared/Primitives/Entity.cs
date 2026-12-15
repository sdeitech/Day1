namespace Platform.Shared.Primitives;

/// <summary>Base class for all persisted domain entities. Identifiers are client-generated UUID v4 values.</summary>
public abstract class Entity
{
    public Guid Id { get; protected set; } = Guid.NewGuid();
}

/// <summary>Adds audit columns. All timestamps are UTC.</summary>
public abstract class AuditableEntity : Entity
{
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public string? CreatedBy { get; set; }
    public DateTime? UpdatedAtUtc { get; set; }
    public string? UpdatedBy { get; set; }

    public void Touch(string? actor)
    {
        UpdatedAtUtc = DateTime.UtcNow;
        UpdatedBy = actor;
    }
}

/// <summary>
/// Optimistic concurrency token. It is a client-maintained GUID so the same behaviour works
/// on PostgreSQL (production) and SQLite (isolated integration tests).
/// </summary>
public abstract class ConcurrencyEntity : AuditableEntity
{
    public Guid RowVersion { get; set; } = Guid.NewGuid();
}
