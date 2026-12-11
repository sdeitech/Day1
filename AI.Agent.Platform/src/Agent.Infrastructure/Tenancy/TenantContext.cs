using Agent.Application.Abstractions;

namespace Agent.Infrastructure.Tenancy;

/// <summary>
/// Scoped tenant holder. Fails closed: when no tenant is set, the global query filters match nothing.
/// The API sets it from the validated JWT; trusted background jobs set it explicitly.
/// </summary>
public sealed class TenantContext : ITenantContext
{
    private string? _tenantId;

    public string TenantId => _tenantId ?? string.Empty;

    public void Set(string tenantId)
    {
        if (string.IsNullOrWhiteSpace(tenantId)) throw new ArgumentException("Tenant id is required.", nameof(tenantId));
        if (_tenantId is not null && _tenantId != tenantId)
            throw new InvalidOperationException("Tenant cannot be changed within a scope.");
        _tenantId = tenantId;
    }
}
