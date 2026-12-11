using Agent.Application.Abstractions;
using Agent.Application.Guards;
using Agent.Application.Orchestration;
using Agent.Application.Services;
using Agent.Application.Tools;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Agent.Application;

public static class DependencyInjection
{
    /// <summary>Registers the reusable agent engine. Agent modules (Clinic, Flourish…) are registered separately.</summary>
    public static IServiceCollection AddAgentApplication(this IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<OrchestratorOptions>(configuration.GetSection(OrchestratorOptions.Section));
        services.AddMemoryCache();
        services.AddSingleton(TimeProvider.System);

        services.AddSingleton<IAgentRegistry, AgentRegistry>();
        services.AddScoped<IToolRegistry, ToolRegistry>();
        services.AddSingleton<PromptBuilder>();

        services.AddScoped<IAgentConfigurationService, AgentConfigurationService>();
        services.AddScoped<IConversationService, ConversationService>();
        services.AddScoped<IConversationDeletionService, ConversationDeletionService>();
        services.AddScoped<IWorkflowEngine, WorkflowEngine>();
        services.AddScoped<IConfirmationService, ConfirmationService>();
        services.AddScoped<ITransactionService, TransactionService>();
        services.AddScoped<IHumanHandoverService, HumanHandoverService>();
        services.AddScoped<IAuditService, AuditService>();
        services.AddScoped<IKnowledgeService, KnowledgeService>();
        services.AddScoped<IToolExecutor, ToolExecutor>();
        services.AddScoped<IAgentOrchestrator, AgentOrchestrator>();

        // Platform tools available to every agent. Tools are scoped: they use scoped services (DbContext…).
        services.AddScoped<IAgentTool, RequestHumanHandoverTool>();
        services.AddScoped<IAgentTool, SearchKnowledgeBaseTool>();

        services.AddSingleton<IConversationGuard, PromptInjectionGuard>();
        services.AddSingleton<IConversationGuard, EscalationKeywordGuard>();
        return services;
    }
}
