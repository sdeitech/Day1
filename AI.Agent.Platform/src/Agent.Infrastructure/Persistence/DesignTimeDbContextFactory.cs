using Agent.Infrastructure.Tenancy;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace Agent.Infrastructure.Persistence;

/// <summary>Used only by `dotnet ef` to create migrations.</summary>
public sealed class DesignTimeDbContextFactory : IDesignTimeDbContextFactory<AgentDbContext>
{
    public AgentDbContext CreateDbContext(string[] args)
    {
        var options = new DbContextOptionsBuilder<AgentDbContext>()
            .UseNpgsql(Environment.GetEnvironmentVariable("AGENT_DESIGN_CONNECTION")
                       ?? "Host=localhost;Port=5432;Database=agent_platform;Username=postgres;Password=design-time-only")
            .Options;
        return new AgentDbContext(options, new TenantContext());
    }
}
