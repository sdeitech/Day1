using Microsoft.EntityFrameworkCore;

namespace Backend.Flms;

public class FlmsDbContext(DbContextOptions<FlmsDbContext> options) : DbContext(options)
{
    public DbSet<FProject> Projects => Set<FProject>();
    public DbSet<FMilestone> Milestones => Set<FMilestone>();
    public DbSet<FActivity> Activities => Set<FActivity>();
    public DbSet<FRisk> Risks => Set<FRisk>();
    public DbSet<FSnapshot> Snapshots => Set<FSnapshot>();
    public DbSet<FPmForecast> PmForecasts => Set<FPmForecast>();
    public DbSet<FAiForecast> AiForecasts => Set<FAiForecast>();
    public DbSet<FAiAction> AiActions => Set<FAiAction>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<FProject>().HasIndex(p => p.Code).IsUnique();
        b.Entity<FSnapshot>().HasIndex(s => new { s.ProjectId, s.Week });
    }
}

/// <summary>
/// Multi-tenant isolation: every client organisation (tenant) has its OWN database file. A request is always opened against the
/// database of the signed-in user's tenant - there is no query that can reach another tenant's data.
/// </summary>
public class TenantDbFactory
{
    public static readonly (string Key, string Name)[] Tenants =
    {
        ("northwind", "Northwind Infrastructure"), ("contoso", "Contoso Energy"), ("fabrikam", "Fabrikam Telecom"),
    };

    public string TenantName(string key) => Tenants.First(t => t.Key == key).Name;
    public string FileName(string key) => $"flms_{key}.db";
    string FullPath(string key) => Path.Combine(AppContext.BaseDirectory, FileName(key));

    public FlmsDbContext Open(string tenant)
    {
        if (!Tenants.Any(t => t.Key == tenant)) throw new ArgumentException("Unknown tenant.");
        var options = new DbContextOptionsBuilder<FlmsDbContext>().UseSqlite($"Data Source={FullPath(tenant)}").Options;
        return new FlmsDbContext(options);
    }
}
