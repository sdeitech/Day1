using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using OrderBookingAgent.AI;
using OrderBookingAgent.AI.Providers;
using OrderBookingAgent.Application;
using OrderBookingAgent.Application.Agent;
using OrderBookingAgent.Application.DTOs;
using OrderBookingAgent.Application.Services;
using OrderBookingAgent.Application.Sessions;
using OrderBookingAgent.Infrastructure;
using OrderBookingAgent.Infrastructure.Persistence;

namespace OrderBookingAgent.Tests.TestInfrastructure;

/// <summary>
/// Builds the real application + infrastructure + AI service graph with an isolated in-memory database per instance.
/// Each call to <see cref="RunAsync{T}"/> uses a fresh DI scope, like one HTTP request.
/// </summary>
public sealed class TestHost : IAsyncDisposable
{
    private TestHost(ServiceProvider services) => Services = services;

    public ServiceProvider Services { get; }

    /// <summary>One EF in-memory root for all hosts (each host uses its own database name) to avoid building an EF service provider per test.</summary>
    private static readonly Microsoft.EntityFrameworkCore.Storage.InMemoryDatabaseRoot SharedDatabaseRoot = new();

    public static readonly AddressDto ValidAddress = new("12 MG Road", null, "Bengaluru", "Karnataka", "560001", "India");

    public static async Task<TestHost> CreateAsync(IChatClient? chatClient = null, IDictionary<string, string?>? settings = null)
    {
        var values = new Dictionary<string, string?>
        {
            ["Database:Provider"] = "InMemory",
            ["Database:InMemoryDatabaseName"] = $"tests-{Guid.NewGuid():N}",
            ["AI:Provider"] = "Mock",
            ["AI:Agent:TimeoutSeconds"] = "30"
        };
        foreach (var (k, v) in settings ?? new Dictionary<string, string?>()) values[k] = v;
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(values).Build();

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(SharedDatabaseRoot);
        services.AddSingleton<IConfiguration>(configuration);
        services.AddApplication(configuration);
        services.AddInfrastructure(configuration);
        services.AddOrderBookingAgent(configuration);
        if (chatClient is not null)
        {
            services.AddSingleton(new ChatClientProvider(chatClient, new AiProviderInfo("Scripted", "scripted-test-client", true, "Scripted fake for tests")));
        }

        var provider = services.BuildServiceProvider(new ServiceProviderOptions { ValidateScopes = true });
        await provider.InitializeDatabaseAsync();
        return new TestHost(provider);
    }

    public async Task<T> RunAsync<T>(Func<IServiceProvider, Task<T>> action)
    {
        await using var scope = Services.CreateAsyncScope();
        return await action(scope.ServiceProvider);
    }

    public async Task RunAsync(Func<IServiceProvider, Task> action)
    {
        await using var scope = Services.CreateAsyncScope();
        await action(scope.ServiceProvider);
    }

    public Task<string> NewSessionAsync() =>
        RunAsync(async sp => (await sp.GetRequiredService<SessionService>().CreateAsync()).SessionId);

    public Task<AgentSessionState?> GetSessionAsync(string sessionId) =>
        RunAsync(sp => sp.GetRequiredService<SessionService>().GetAsync(sessionId));

    public Task<AgentChatResult> ChatAsync(string sessionId, string message) =>
        RunAsync(sp => sp.GetRequiredService<IAgentChatService>().ChatAsync(sessionId, message));

    public Task<int> StockAsync(int productId) =>
        RunAsync(async sp => (await sp.GetRequiredService<OrderBookingDbContext>().Products.FindAsync(productId))!.AvailableQuantity);

    /// <summary>Creates a complete draft (items + customer + address) and presents the summary, i.e. ready to confirm.</summary>
    public async Task<OrderSummaryDto> CreateDraftAwaitingConfirmationAsync(string sessionId, string email, params OrderItemRequest[] items)
    {
        var created = await RunAsync(sp => sp.GetRequiredService<DraftOrderService>().CreateDraftAsync(sessionId,
            new CreateDraftRequest(items, new CustomerInfoInput("Test Customer", email, "9876501234"), ValidAddress)));
        Assert.True(created.Succeeded, created.Error?.Message);

        var summary = await RunAsync(sp => sp.GetRequiredService<DraftOrderService>().GetSummaryAsync(sessionId, requestConfirmation: true));
        Assert.True(summary.Succeeded, summary.Error?.Message);
        Assert.True(summary.Data!.AwaitingConfirmation);
        return summary.Data.Summary;
    }

    public Task<Application.Common.ServiceResult<ConfirmOrderResultDto>> ConfirmByCustomerAsync(string sessionId, OrderSummaryDto draft, string? idempotencyKey = null) =>
        RunAsync(sp => sp.GetRequiredService<OrderBookingService>().ConfirmAsync(
            new ConfirmOrderCommand(sessionId, ConfirmationChannel.CustomerAction, draft.OrderId, draft.Version, idempotencyKey)));

    public ValueTask DisposeAsync() => Services.DisposeAsync();
}
