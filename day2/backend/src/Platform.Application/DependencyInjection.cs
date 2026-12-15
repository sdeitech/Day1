using Microsoft.Extensions.DependencyInjection;
using Platform.Application.Abstractions.Agents;
using Platform.Application.Abstractions.AI;
using Platform.Application.Abstractions.Security;
using Platform.Application.Agents;
using Platform.Application.Orchestration;
using Platform.Application.Services;
using Platform.Application.Services.Clinical;
using Platform.Application.Services.Conversations;
using Platform.Application.Services.Identity;
using Platform.Application.Services.Logistics;
using Platform.Application.Tools;

namespace Platform.Application;

public static class DependencyInjection
{
    public static IServiceCollection AddApplication(this IServiceCollection services)
    {
        services.AddScoped<AuditTrail>();

        services.AddScoped<IClinicalExtractionService, ClinicalExtractionService>();
        services.AddScoped<ILogisticsExtractionService, LogisticsExtractionService>();
        services.AddScoped<ISpeechToTextService, SpeechToTextService>();
        services.AddScoped<ClinicalRecordService>();
        services.AddScoped<LogisticsBookingService>();
        services.AddScoped<ConversationService>();
        services.AddScoped<DashboardService>();
        services.AddScoped<AIStatusService>();
        services.AddScoped<IAuthService, AuthService>();

        services.AddScoped<IntentDetectionAgent>();
        services.AddScoped<ClinicalExtractionAgent>();
        services.AddScoped<LogisticsExtractionAgent>();
        services.AddScoped<ValidationAgent>();
        services.AddScoped<ReviewAgent>();
        services.AddScoped<IAgentRegistry, AgentRegistry>();
        services.AddScoped<IToolRegistry, ToolRegistry>();
        services.AddScoped<IAgentOrchestrator, AgentOrchestrator>();

        services.AddScoped<ITool, ClinicalSchemaValidationTool>();
        services.AddScoped<ITool, LogisticsSchemaValidationTool>();
        services.AddScoped<ITool, PincodeValidationTool>();
        services.AddScoped<ITool, PhoneValidationTool>();
        services.AddScoped<ITool, DateNormalizationTool>();

        return services;
    }
}
