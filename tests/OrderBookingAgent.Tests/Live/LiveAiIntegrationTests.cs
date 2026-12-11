using OrderBookingAgent.Application.Agent;
using OrderBookingAgent.Tests.TestInfrastructure;

namespace OrderBookingAgent.Tests.Live;

/// <summary>Runs only when live credentials are present in environment variables; otherwise reported as Skipped.</summary>
public sealed class LiveAiFactAttribute : FactAttribute
{
    public LiveAiFactAttribute()
    {
        if (LiveAiSettings.Resolve() is null)
        {
            Skip = "Live AI test skipped: set AI__OpenAI__ApiKey (OpenAI) or AI__AzureOpenAI__Endpoint/ApiKey/Deployment (Azure OpenAI).";
        }
    }
}

internal static class LiveAiSettings
{
    public static Dictionary<string, string?>? Resolve()
    {
        string? Env(string name) => Environment.GetEnvironmentVariable(name);

        if (!string.IsNullOrWhiteSpace(Env("AI__AzureOpenAI__ApiKey")) && !string.IsNullOrWhiteSpace(Env("AI__AzureOpenAI__Endpoint")) && !string.IsNullOrWhiteSpace(Env("AI__AzureOpenAI__Deployment")))
        {
            return new()
            {
                ["AI:Provider"] = "AzureOpenAI",
                ["AI:AllowMockFallback"] = "false",
                ["AI:AzureOpenAI:Endpoint"] = Env("AI__AzureOpenAI__Endpoint"),
                ["AI:AzureOpenAI:ApiKey"] = Env("AI__AzureOpenAI__ApiKey"),
                ["AI:AzureOpenAI:Deployment"] = Env("AI__AzureOpenAI__Deployment")
            };
        }

        var openAiKey = Env("AI__OpenAI__ApiKey") ?? Env("OPENAI_API_KEY");
        if (!string.IsNullOrWhiteSpace(openAiKey))
        {
            return new()
            {
                ["AI:Provider"] = "OpenAI",
                ["AI:AllowMockFallback"] = "false",
                ["AI:OpenAI:ApiKey"] = openAiKey,
                ["AI:OpenAI:Model"] = Env("AI__OpenAI__Model") ?? "gpt-4.1-mini"
            };
        }

        return null;
    }
}

[Trait("Category", "LiveAI")]
public class LiveAiIntegrationTests
{
    [LiveAiFact]
    public async Task Live_model_uses_tools_and_books_only_after_confirmation()
    {
        await using var host = await TestHost.CreateAsync(settings: LiveAiSettings.Resolve());
        var session = await host.NewSessionAsync();

        var r1 = await host.ChatAsync(session,
            "I'd like to buy 1 Logitech M331 silent wireless mouse. My name is Live Test, email live.test@example.com, phone 9876501234, " +
            "deliver to 12 MG Road, Bengaluru, Karnataka 560001. Please show me the final summary.");

        Assert.False(r1.Provider.IsMock);
        Assert.Equal(AgentRunStatus.Completed, r1.Status);
        Assert.Contains(r1.ToolCalls, t => t.ToolName == "SearchProducts");
        Assert.Contains(r1.ToolCalls, t => t.ToolName is "CreateDraftOrder" or "UpdateDraftOrder");
        Assert.DoesNotContain(r1.ToolCalls, t => t.ToolName == "ConfirmOrder" && t.Status == ToolExecutionStatus.Succeeded);
        Assert.Equal(200, await host.StockAsync(8));

        var r2 = r1.AwaitingConfirmation ? r1 : await host.ChatAsync(session, "Please show me the order summary.");
        Assert.True(r2.AwaitingConfirmation, r2.Reply);

        var r3 = await host.ChatAsync(session, "yes, confirm");
        Assert.NotNull(r3.ConfirmedOrder);
        Assert.Equal(199, await host.StockAsync(8));
    }
}
