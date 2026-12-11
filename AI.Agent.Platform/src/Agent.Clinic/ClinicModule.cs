using Agent.Application.Abstractions;
using Agent.Clinic.Integration;
using Agent.Clinic.Tools;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Agent.Clinic;

public static class ClinicModule
{
    /// <summary>Registers the clinic agent: definition, tools, guardrails, reconciler and the clinic system adapter.</summary>
    public static IServiceCollection AddClinicAgent(this IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<ClinicOptions>(configuration.GetSection(ClinicOptions.Section));
        var mode = configuration[$"{ClinicOptions.Section}:Mode"] ?? "Mock";
        if (mode.Equals("Mock", StringComparison.OrdinalIgnoreCase))
            services.AddSingleton<IClinicApiClient, MockClinicApiClient>();
        else
            throw new InvalidOperationException(
                "Clinic Mode 'Live' requires a real clinic API adapter, which cannot be built until the clinic API contract is provided (see docs/04-API-Gap-Analysis.md).");

        services.AddSingleton<IPatientService>(sp => sp.GetRequiredService<IClinicApiClient>());
        services.AddSingleton<IProviderService>(sp => sp.GetRequiredService<IClinicApiClient>());
        services.AddSingleton<IAppointmentService>(sp => sp.GetRequiredService<IClinicApiClient>());

        services.AddSingleton<IAgent, ClinicAgent>();
        services.AddSingleton<IConversationGuard, EmergencyGuard>();
        services.AddScoped<ITransactionReconciler, ClinicTransactionReconciler>();

        services.AddScoped<IAgentTool, GetClinicsTool>();
        services.AddScoped<IAgentTool, GetSpecialtiesTool>();
        services.AddScoped<IAgentTool, SearchProvidersTool>();
        services.AddScoped<IAgentTool, VerifyPatientTool>();
        services.AddScoped<IAgentTool, RegisterPatientTool>();
        services.AddScoped<IAgentTool, GetAppointmentTypesTool>();
        services.AddScoped<IAgentTool, GetAvailableSlotsTool>();
        services.AddScoped<IAgentTool, PrepareAppointmentBookingTool>();
        services.AddScoped<IAgentTool, ConfirmAppointmentBookingTool>();
        services.AddScoped<IAgentTool, GetMyAppointmentsTool>();
        services.AddScoped<IAgentTool, GetAppointmentDetailsTool>();
        services.AddScoped<IAgentTool, RescheduleAppointmentTool>();
        services.AddScoped<IAgentTool, ConfirmAppointmentRescheduleTool>();
        services.AddScoped<IAgentTool, CancelAppointmentTool>();
        services.AddScoped<IAgentTool, ConfirmAppointmentCancellationTool>();
        return services;
    }
}
