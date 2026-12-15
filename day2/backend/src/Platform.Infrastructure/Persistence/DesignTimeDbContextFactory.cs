using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace Platform.Infrastructure.Persistence;

/// <summary>
/// Design-time factory so `dotnet ef migrations` always targets PostgreSQL, regardless of the
/// development fallback (SQLite) configured for the API. The connection string is a placeholder and
/// is only used to build the model, never to connect.
/// </summary>
public sealed class DesignTimeDbContextFactory : IDesignTimeDbContextFactory<ApplicationDbContext>
{
    public ApplicationDbContext CreateDbContext(string[] args)
    {
        var options = new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseNpgsql("Host=localhost;Port=5432;Database=platform;Username=postgres;Password=postgres")
            .Options;
        return new ApplicationDbContext(options);
    }
}
