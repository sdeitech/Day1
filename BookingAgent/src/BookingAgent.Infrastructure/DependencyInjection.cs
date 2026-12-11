using Anthropic;
using BookingAgent.Core.Agent;
using BookingAgent.Core.Repositories;
using BookingAgent.Infrastructure.Ai;
using BookingAgent.Infrastructure.Persistence;
using BookingAgent.Infrastructure.Persistence.Repositories;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;

namespace BookingAgent.Infrastructure;

public static class AiProviders
{
    public const string Gemini = "Gemini";
    public const string Anthropic = "Anthropic";
}

public static class DependencyInjection
{
    public static IServiceCollection AddBookingAgentInfrastructure(this IServiceCollection services, IConfiguration config)
    {
        var connection = config.GetConnectionString("Default")
                         ?? throw new InvalidOperationException("ConnectionStrings:Default is not configured.");

        // SQLite keeps the sample self-contained. For SQL Server swap UseSqlite for UseSqlServer and add migrations.
        services.AddDbContext<AppDbContext>(o => o.UseSqlite(connection));
        services.AddScoped<IUnitOfWork>(sp => sp.GetRequiredService<AppDbContext>());

        services.AddScoped<IDoctorRepository, DoctorRepository>();
        services.AddScoped<IAppointmentRepository, AppointmentRepository>();
        services.AddScoped<IDoctorScheduleRepository, DoctorScheduleRepository>();
        services.AddScoped<IBouquetRepository, BouquetRepository>();
        services.AddScoped<IFlowerOrderRepository, FlowerOrderRepository>();
        services.AddScoped<IConversationRepository, ConversationRepository>();
        services.AddScoped<IPendingActionRepository, PendingActionRepository>();

        // The model provider is a configuration choice: "Gemini" (free AI Studio tier) or "Anthropic".
        var provider = config["Ai:Provider"] ?? AiProviders.Gemini;
        switch (provider.ToLowerInvariant())
        {
            case "gemini":
                services.Configure<GeminiOptions>(config.GetSection(GeminiOptions.Section));
                services.AddSingleton<IAiChatClient>(sp =>
                {
                    var opt = sp.GetRequiredService<IOptions<GeminiOptions>>().Value;
                    var baseUrl = opt.BaseUrl.EndsWith('/') ? opt.BaseUrl : opt.BaseUrl + "/";
                    var http = new HttpClient(new SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(5) })
                    {
                        BaseAddress = new Uri(baseUrl),
                        Timeout = TimeSpan.FromSeconds(opt.TimeoutSeconds),
                    };
                    return ActivatorUtilities.CreateInstance<GeminiChatClient>(sp, http);
                });
                break;

            case "anthropic":
                services.Configure<AnthropicOptions>(config.GetSection(AnthropicOptions.Section));
                services.AddSingleton(sp =>
                {
                    var apiKey = sp.GetRequiredService<IOptions<AnthropicOptions>>().Value.ApiKey;
                    return string.IsNullOrWhiteSpace(apiKey) ? new AnthropicClient() : new AnthropicClient { ApiKey = apiKey };
                });
                services.AddSingleton<IAiChatClient, AnthropicChatClient>();
                break;

            default:
                throw new InvalidOperationException($"Ai:Provider '{provider}' is not supported. Use '{AiProviders.Gemini}' or '{AiProviders.Anthropic}'.");
        }
        return services;
    }
}
