using System.Net.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Platform.AI.Providers;
using Platform.Application.Abstractions.AI;
using Platform.Application.Configuration;

namespace Platform.AI;

public static class DependencyInjection
{
    public static IServiceCollection AddPlatformAI(this IServiceCollection services, IConfiguration configuration)
    {
        services.Configure<AIOptions>(configuration.GetSection(AIOptions.SectionName));
        services.Configure<SpeechOptions>(configuration.GetSection(SpeechOptions.SectionName));

        services.AddSingleton<IPromptProvider, PromptProvider>();
        services.AddSingleton<IStructuredOutputValidator, StructuredOutputValidator>();
        services.AddSingleton<IInputSanitizer, InputSanitizer>();

        services.AddHttpClient("ai-llm", (sp, client) =>
        {
            var options = sp.GetRequiredService<IOptions<AIOptions>>().Value;
            client.Timeout = TimeSpan.FromSeconds(Math.Max(10, options.TimeoutSeconds + 15));
            client.DefaultRequestHeaders.UserAgent.ParseAdd("ai-platform/1.0");
        });

        services.AddHttpClient("ai-speech", (sp, client) =>
        {
            var options = sp.GetRequiredService<IOptions<SpeechOptions>>().Value;
            client.Timeout = TimeSpan.FromSeconds(Math.Max(20, options.TimeoutSeconds + 15));
            client.DefaultRequestHeaders.UserAgent.ParseAdd("ai-platform/1.0");
        });

        services.AddScoped<ILLMProvider>(sp =>
        {
            var options = sp.GetRequiredService<IOptions<AIOptions>>().Value;
            if (options.Provider.Equals("mock", StringComparison.OrdinalIgnoreCase) ||
                string.IsNullOrWhiteSpace(options.ApiKey))
            {
                return new MockLlmProvider();
            }

            var http = sp.GetRequiredService<IHttpClientFactory>().CreateClient("ai-llm");
            return new OpenAiCompatibleLlmProvider(http, sp.GetRequiredService<IOptions<AIOptions>>());
        });

        services.AddScoped<ISpeechToTextProvider>(sp =>
        {
            var options = sp.GetRequiredService<IOptions<SpeechOptions>>().Value;
            var ai = sp.GetRequiredService<IOptions<AIOptions>>().Value;
            if (options.Provider.Equals("mock", StringComparison.OrdinalIgnoreCase) ||
                string.IsNullOrWhiteSpace(options.ApiKey))
            {
                return new MockSpeechToTextProvider(sp.GetRequiredService<IOptions<AIOptions>>());
            }

            var http = sp.GetRequiredService<IHttpClientFactory>().CreateClient("ai-speech");
            return new WhisperSpeechToTextProvider(http, sp.GetRequiredService<IOptions<SpeechOptions>>(),
                sp.GetRequiredService<IOptions<AIOptions>>());
        });

        return services;
    }
}
