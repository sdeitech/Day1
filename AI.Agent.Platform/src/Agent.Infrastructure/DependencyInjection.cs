using Agent.Application.Abstractions;
using Agent.Infrastructure.Background;
using Agent.Infrastructure.Documents;
using Agent.Infrastructure.Llm;
using Agent.Infrastructure.Notifications;
using Agent.Infrastructure.Persistence;
using Agent.Infrastructure.Session;
using Agent.Infrastructure.Tenancy;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Http.Resilience;
using StackExchange.Redis;

namespace Agent.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddAgentInfrastructure(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddScoped<ITenantContext, TenantContext>();

        // ---- Database (PostgreSQL; InMemory only for tests/quick demos) ----
        var provider = configuration["Database:Provider"] ?? "Postgres";
        services.AddDbContext<AgentDbContext>(options =>
        {
            if (provider.Equals("InMemory", StringComparison.OrdinalIgnoreCase))
                options.UseInMemoryDatabase(configuration["Database:InMemoryName"] ?? "agent-platform");
            else
                options.UseNpgsql(configuration.GetConnectionString("Postgres")
                                  ?? throw new InvalidOperationException("ConnectionStrings:Postgres is not configured."),
                    npgsql => npgsql.EnableRetryOnFailure(3));
        });
        services.AddScoped<IAgentDbContext>(sp => sp.GetRequiredService<AgentDbContext>());

        // ---- Redis session state (falls back to in-memory for single-instance development) ----
        var redis = configuration.GetConnectionString("Redis");
        if (!string.IsNullOrWhiteSpace(redis))
        {
            services.AddSingleton<IConnectionMultiplexer>(_ =>
            {
                var options = ConfigurationOptions.Parse(redis);
                options.AbortOnConnectFail = false;
                return ConnectionMultiplexer.Connect(options);
            });
            services.AddSingleton<ISessionStateService, RedisSessionStateService>();
        }
        else
        {
            services.AddSingleton<ISessionStateService, InMemorySessionStateService>();
        }

        // ---- LLM providers (OpenAI-compatible HTTP, resilient) ----
        services.Configure<LlmOptions>(configuration.GetSection(LlmOptions.Section));
        var llm = configuration.GetSection(LlmOptions.Section).Get<LlmOptions>() ?? new LlmOptions();
        foreach (var (name, opts) in llm.Providers)
        {
            services.AddHttpClient(OpenAiCompatibleProvider.HttpClientPrefix + name, c => c.Timeout = Timeout.InfiniteTimeSpan)
                .AddStandardResilienceHandler(o =>
                {
                    var attempt = TimeSpan.FromSeconds(Math.Max(10, opts.TimeoutSeconds));
                    o.AttemptTimeout.Timeout = attempt;
                    o.TotalRequestTimeout.Timeout = attempt * (opts.MaxRetries + 1) + TimeSpan.FromSeconds(10);
                    o.CircuitBreaker.SamplingDuration = attempt * 2 + TimeSpan.FromSeconds(1);
                    o.Retry.MaxRetryAttempts = Math.Max(1, opts.MaxRetries);
                    o.Retry.UseJitter = true;
                });
        }
        services.AddSingleton<ILLMProviderFactory, LlmProviderFactory>();

        services.AddSingleton<IDocumentTextExtractor, PlainTextExtractor>();
        services.AddSingleton<IDocumentTextExtractor, PdfTextExtractor>();
        services.AddScoped<INotificationService, LoggingNotificationService>();

        services.Configure<MaintenanceOptions>(configuration.GetSection(MaintenanceOptions.Section));
        if (configuration.GetValue("Maintenance:Enabled", true))
            services.AddHostedService<MaintenanceService>();
        return services;
    }
}
