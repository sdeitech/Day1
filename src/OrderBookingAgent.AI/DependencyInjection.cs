using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using OrderBookingAgent.AI.Configuration;
using OrderBookingAgent.AI.Providers;
using OrderBookingAgent.AI.Tools;
using OrderBookingAgent.Application.Agent;

namespace OrderBookingAgent.AI;

public static class DependencyInjection
{
    public static IServiceCollection AddOrderBookingAgent(this IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<AiOptions>(configuration.GetSection(AiOptions.SectionName));
        services.AddSingleton<ChatClientProvider>();
        services.AddScoped<ToolExecutionContext>();
        services.AddScoped<OrderAgentTools>();
        services.AddScoped<IAgentChatService, OrderBookingAgentService>();
        return services;
    }
}
