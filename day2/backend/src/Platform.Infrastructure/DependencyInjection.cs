using Microsoft.AspNetCore.Builder;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Platform.Application.Abstractions.Persistence;
using Platform.Application.Abstractions.Security;
using Platform.Application.Configuration;
using Platform.Infrastructure.Persistence;
using Platform.Infrastructure.Security;

namespace Platform.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(this IServiceCollection services,
        IConfiguration configuration)
    {
        services.Configure<JwtOptions>(configuration.GetSection(JwtOptions.SectionName));
        services.Configure<CorsOptions>(configuration.GetSection(CorsOptions.SectionName));
        services.Configure<RetentionOptions>(configuration.GetSection(RetentionOptions.SectionName));
        services.Configure<StorageOptions>(configuration.GetSection(StorageOptions.SectionName));
        services.Configure<SeedOptions>(configuration.GetSection(SeedOptions.SectionName));
        services.Configure<PlatformInfoOptions>(configuration.GetSection(PlatformInfoOptions.SectionName));

        var provider = configuration["Database:Provider"]?.Trim().ToLowerInvariant() ?? "postgresql";
        services.AddDbContext<ApplicationDbContext>(options =>
        {
            if (provider == "sqlite")
            {
                var path = configuration["Database:SqlitePath"];
                if (string.IsNullOrWhiteSpace(path))
                {
                    path = Path.Combine(AppContext.BaseDirectory, "platform-dev.db");
                }

                options.UseSqlite($"Data Source={path}");
                return;
            }

            var connectionString = configuration.GetConnectionString("Default");
            if (string.IsNullOrWhiteSpace(connectionString))
            {
                throw new InvalidOperationException(
                    "ConnectionStrings:Default is required for PostgreSQL. Set ConnectionStrings__Default.");
            }

            options.UseNpgsql(connectionString, npgsql => npgsql.EnableRetryOnFailure(3));
        });

        services.AddScoped<IApplicationDbContext>(sp => sp.GetRequiredService<ApplicationDbContext>());
        services.AddScoped<ICurrentUser, CurrentUser>();
        services.AddSingleton<IPasswordHasher, BCryptPasswordHasher>();
        services.AddScoped<ITokenService, JwtTokenService>();
        services.AddScoped<DatabaseSeeder>();

        services.AddHealthChecks().AddDbContextCheck<ApplicationDbContext>("database");

        return services;
    }

    /// <summary>Applies migrations on PostgreSQL and creates the schema for the SQLite dev fallback.</summary>
    public static async Task InitializeDatabaseAsync(this WebApplication app, CancellationToken cancellationToken = default)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        var provider = app.Configuration["Database:Provider"]?.Trim().ToLowerInvariant() ?? "postgresql";

        if (provider == "sqlite")
        {
            await db.Database.EnsureCreatedAsync(cancellationToken);
        }
        else
        {
            await db.Database.MigrateAsync(cancellationToken);
        }

        if ((app.Configuration.GetSection(SeedOptions.SectionName)["Enabled"] ?? "true")
            .Equals("true", StringComparison.OrdinalIgnoreCase))
        {
            await scope.ServiceProvider.GetRequiredService<DatabaseSeeder>().SeedAsync(cancellationToken);
        }
    }
}
