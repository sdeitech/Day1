using BookingAgent.Application.Abstractions;
using BookingAgent.Infrastructure.Persistence;
using BookingAgent.Infrastructure.Services;
using Microsoft.EntityFrameworkCore;
using Polly;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace BookingAgent.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(this IServiceCollection services, IConfiguration config)
    {
        var provider = config["Database:Provider"] ?? "SqlServer";
        var cs = config.GetConnectionString("Default") ?? (provider == "SqliteMemory" ? "" : throw new InvalidOperationException("ConnectionStrings:Default is required."));
        if (provider.Equals("SqliteMemory", StringComparison.OrdinalIgnoreCase))
        {
            // Demo mode: nothing to install, nothing persisted. One shared open connection keeps the in-memory DB alive.
            var keep = new Microsoft.Data.Sqlite.SqliteConnection("Data Source=:memory:");
            keep.Open();
            services.AddSingleton(keep);
            services.AddDbContext<AppDbContext>((sp, o) => o.UseSqlite(sp.GetRequiredService<Microsoft.Data.Sqlite.SqliteConnection>()));
        }
        else services.AddDbContext<AppDbContext>(o =>
        {
            if (provider.Equals("Sqlite", StringComparison.OrdinalIgnoreCase)) o.UseSqlite(cs);
            else o.UseSqlServer(cs, sql => sql.MigrationsAssembly(typeof(AppDbContext).Assembly.FullName));
        });
        services.AddScoped<IAppDbContext>(sp => sp.GetRequiredService<AppDbContext>());

        services.Configure<JwtOptions>(config.GetSection(JwtOptions.Section));
        services.Configure<PaymentOptions>(config.GetSection(PaymentOptions.Section));
        services.Configure<AgentOptions>(config.GetSection(AgentOptions.Section));
        services.Configure<BusinessOptions>(config.GetSection(BusinessOptions.Section));

        services.AddSingleton<ITokenService, JwtTokenService>();
        services.AddSingleton<IPaymentGateway, SimulatedPaymentGateway>();
        services.TryAddNotification();

        services.AddHttpClient<IAgentClient, AgentHttpClient>((sp, http) =>
        {
            var o = sp.GetRequiredService<IOptions<AgentOptions>>().Value;
            http.BaseAddress = new Uri(o.BaseUrl);
            http.Timeout = Timeout.InfiniteTimeSpan; // governed by the resilience handler below
            http.DefaultRequestHeaders.Add("X-Agent-Key", o.ApiKey);
        }).AddResilienceHandler("agent", (b, ctx) =>
        {
            var o = ctx.ServiceProvider.GetRequiredService<IOptions<AgentOptions>>().Value;
            b.AddTimeout(TimeSpan.FromSeconds(o.TimeoutSeconds));
            b.AddCircuitBreaker(new Microsoft.Extensions.Http.Resilience.HttpCircuitBreakerStrategyOptions
            { SamplingDuration = TimeSpan.FromSeconds(60), MinimumThroughput = 6, FailureRatio = 0.7, BreakDuration = TimeSpan.FromSeconds(20) });
        });

        var redis = config.GetConnectionString("Redis");
        if (!string.IsNullOrWhiteSpace(redis)) services.AddStackExchangeRedisCache(o => o.Configuration = redis);
        else services.AddDistributedMemoryCache();
        return services;
    }

    private static void TryAddNotification(this IServiceCollection s) =>
        s.AddScoped<INotificationService, LoggingNotificationService>();
}
