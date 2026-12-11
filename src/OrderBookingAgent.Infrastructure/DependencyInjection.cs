using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using OrderBookingAgent.Application.Abstractions;
using OrderBookingAgent.Application.Options;
using OrderBookingAgent.Application.Sessions;
using OrderBookingAgent.Infrastructure.Persistence;
using OrderBookingAgent.Infrastructure.Services;
using OrderBookingAgent.Infrastructure.Sessions;

namespace OrderBookingAgent.Infrastructure;

public sealed class DatabaseOptions
{
    public const string SectionName = "Database";

    /// <summary>"InMemory" (default POC) or "PostgreSQL".</summary>
    public string Provider { get; set; } = "InMemory";
    public string InMemoryDatabaseName { get; set; } = "OrderBookingAgent";
    public bool SeedSampleData { get; set; } = true;
}

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(this IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<DatabaseOptions>(configuration.GetSection(DatabaseOptions.SectionName));
        var dbOptions = configuration.GetSection(DatabaseOptions.SectionName).Get<DatabaseOptions>() ?? new DatabaseOptions();

        // In-memory database root (TryAdd: tests may share one root and isolate by database name).
        services.TryAddSingleton<InMemoryDatabaseRoot>();
        services.AddDbContext<OrderBookingDbContext>((sp, options) =>
        {
            if (string.Equals(dbOptions.Provider, "PostgreSQL", StringComparison.OrdinalIgnoreCase))
            {
                var cs = configuration.GetConnectionString("OrderBookingDb")
                         ?? throw new InvalidOperationException("ConnectionStrings:OrderBookingDb is required when Database:Provider is PostgreSQL.");
                options.UseNpgsql(cs);
            }
            else
            {
                options.UseInMemoryDatabase(dbOptions.InMemoryDatabaseName, sp.GetRequiredService<InMemoryDatabaseRoot>())
                    .ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning));
            }
        });

        services.AddScoped<IProductRepository, ProductRepository>();
        services.AddScoped<ICustomerRepository, CustomerRepository>();
        services.AddScoped<IOrderRepository, OrderRepository>();
        services.AddScoped<IUnitOfWork, UnitOfWork>();

        services.AddSingleton<IClock, SystemClock>();
        services.AddSingleton<IOrderNumberGenerator, OrderNumberGenerator>();

        // Swap for a Redis-backed ISessionStore in production (see ARCHITECTURE.md).
        services.AddSingleton<ISessionStore, InMemorySessionStore>();
        return services;
    }

    /// <summary>Creates the schema (POC: EnsureCreated; use EF migrations for PostgreSQL in production) and seeds sample data.</summary>
    public static async Task InitializeDatabaseAsync(this IServiceProvider services, CancellationToken ct = default)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<OrderBookingDbContext>();
        var options = scope.ServiceProvider.GetRequiredService<IOptions<DatabaseOptions>>().Value;
        var commerce = scope.ServiceProvider.GetRequiredService<IOptions<CommerceOptions>>().Value;
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();
        var logger = scope.ServiceProvider.GetRequiredService<ILoggerFactory>().CreateLogger("DatabaseInitializer");

        await db.Database.EnsureCreatedAsync(ct);
        if (options.SeedSampleData && !await db.Products.AnyAsync(ct))
        {
            db.Products.AddRange(SeedData.Products(commerce.Currency));
            db.Customers.AddRange(SeedData.Customers(clock.UtcNow));
            await db.SaveChangesAsync(ct);
            logger.LogInformation("Seeded {ProductCount} products and {CustomerCount} customers", await db.Products.CountAsync(ct), await db.Customers.CountAsync(ct));
        }
    }
}
