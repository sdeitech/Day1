using Agent.Application.Abstractions;
using Agent.Flourish.Integration;
using Agent.Flourish.Tools;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Agent.Flourish;

public static class FlourishModule
{
    public static IServiceCollection AddFlourishAgent(this IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<FlourishOptions>(configuration.GetSection(FlourishOptions.Section));
        var mode = configuration[$"{FlourishOptions.Section}:Mode"] ?? "Mock";
        if (mode.Equals("Mock", StringComparison.OrdinalIgnoreCase))
            services.AddSingleton<IFlourishApiClient, MockFlourishApiClient>();
        else
            throw new InvalidOperationException(
                "Flourish Mode 'Live' requires a real adapter; Flourish API contracts and business rules have not been provided yet (see docs/04-API-Gap-Analysis.md).");

        services.AddSingleton<IProductService>(sp => sp.GetRequiredService<IFlourishApiClient>());
        services.AddSingleton<IInventoryService>(sp => sp.GetRequiredService<IFlourishApiClient>());
        services.AddSingleton<IOrderService>(sp => sp.GetRequiredService<IFlourishApiClient>());
        services.AddSingleton<IPaymentService>(sp => sp.GetRequiredService<IFlourishApiClient>());

        services.AddSingleton<IAgent, FlourishAgent>();
        services.AddScoped<ITransactionReconciler, FlourishTransactionReconciler>();
        services.AddScoped<PaymentWebhookHandler>();

        services.AddScoped<IAgentTool, SearchProductsTool>();
        services.AddScoped<IAgentTool, GetProductDetailsTool>();
        services.AddScoped<IAgentTool, CheckInventoryTool>();
        services.AddScoped<IAgentTool, VerifyCustomerTool>();
        services.AddScoped<IAgentTool, CreateCartTool>();
        services.AddScoped<IAgentTool, AddCartItemTool>();
        services.AddScoped<IAgentTool, UpdateCartItemTool>();
        services.AddScoped<IAgentTool, RemoveCartItemTool>();
        services.AddScoped<IAgentTool, CalculateOrderTotalTool>();
        services.AddScoped<IAgentTool, ValidateDeliveryAddressTool>();
        services.AddScoped<IAgentTool, GetDeliveryOptionsTool>();
        services.AddScoped<IAgentTool, PrepareOrderTool>();
        services.AddScoped<IAgentTool, ConfirmOrderTool>();
        services.AddScoped<IAgentTool, CreatePaymentSessionTool>();
        services.AddScoped<IAgentTool, GetOrderStatusTool>();
        services.AddScoped<IAgentTool, CancelOrderTool>();
        services.AddScoped<IAgentTool, ConfirmOrderCancellationTool>();
        return services;
    }
}
