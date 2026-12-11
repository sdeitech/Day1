using BookingAgent.Core.Agent;
using BookingAgent.Core.Agent.Tools;
using BookingAgent.Core.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace BookingAgent.Core;

public static class DependencyInjection
{
    public static IServiceCollection AddBookingAgentCore(this IServiceCollection services, IConfiguration config)
    {
        services.Configure<AgentOptions>(config.GetSection(AgentOptions.Section));
        services.Configure<ClinicOptions>(config.GetSection(ClinicOptions.Section));
        services.Configure<FlowerShopOptions>(config.GetSection(FlowerShopOptions.Section));

        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<IConversationLock, InProcessConversationLock>();
        services.AddSingleton<IDoctorLock, InProcessDoctorLock>();
        services.AddSingleton<EmergencyGuardrail>();
        services.AddSingleton<OutputGuardrail>();

        services.AddScoped<IAppointmentService, AppointmentService>();
        services.AddScoped<IDoctorScheduleService, DoctorScheduleService>();
        services.AddScoped<IFlowerService, FlowerService>();

        // Capability registry: add a capability by registering another IAgentTool. The orchestrator never changes.
        services.AddScoped<IAgentTool, SearchDoctorsTool>();
        services.AddScoped<IAgentTool, ListAvailableSlotsTool>();
        services.AddScoped<IAgentTool, ListMyAppointmentsTool>();
        services.AddScoped<IAgentTool, BookAppointmentTool>();
        services.AddScoped<IAgentTool, SearchFlowersTool>();
        services.AddScoped<IAgentTool, ListMyOrdersTool>();
        services.AddScoped<IAgentTool, OrderFlowersTool>();
        services.AddScoped<IToolRegistry, ToolRegistry>();

        services.AddScoped<IAgentOrchestrator, AgentOrchestrator>();
        return services;
    }
}
