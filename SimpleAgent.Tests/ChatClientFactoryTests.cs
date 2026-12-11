using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
using SimpleAgent.Agent;

namespace SimpleAgent.Tests;

public class ChatClientFactoryTests
{
    private static readonly ChatMessage[] Hello = [new(ChatRole.User, "hi")];

    // ---------- Positive ----------

    [Theory]
    [InlineData("Gemini", "Gemini")]
    [InlineData("gemini", "Gemini")]
    [InlineData("Google", "Gemini")]
    [InlineData("", "Gemini")]          // default provider
    [InlineData(null, "Gemini")]
    [InlineData("Sarvam", "Sarvam")]
    [InlineData("SarvamAI", "Sarvam")]
    [InlineData("OpenAI", "OpenAI")]
    [InlineData("openai", "OpenAI")]
    public void Resolves_provider_names(string? configured, string expected)
    {
        Assert.Equal(expected, ChatClientFactory.Resolve(configured).Name);
    }

    [Fact]
    public async Task Gemini_calls_openai_compatible_endpoint_with_default_model_and_bearer_key()
    {
        var fake = new FakeLlmHandler().Text("ok");
        var client = ChatClientFactory.Create(new AgentOptions(), "gemini-key", new HttpClient(fake), maxRetries: 0);   // default provider

        await client.GetResponseAsync(Hello);

        var req = Assert.Single(fake.Requests);
        Assert.Equal("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", req.Uri.ToString());
        Assert.Equal("Bearer gemini-key", req.Authorization);
        Assert.Equal("gemini-3.8-flash", req.Body.RootElement.GetProperty("model").GetString());
    }

    [Fact]
    public async Task Sarvam_calls_v2_endpoint_with_default_model_and_bearer_key()
    {
        var fake = new FakeLlmHandler().Text("ok");
        var client = ChatClientFactory.Create(new AgentOptions { Provider = "Sarvam" }, "sarvam-key", new HttpClient(fake), maxRetries: 0);

        await client.GetResponseAsync(Hello);

        var req = Assert.Single(fake.Requests);
        Assert.Equal("https://api.sarvam.ai/v2/chat/completions", req.Uri.ToString());
        Assert.Equal("Bearer sarvam-key", req.Authorization);
        Assert.Equal("sarvam-105b", req.Body.RootElement.GetProperty("model").GetString());
    }

    [Fact]
    public async Task OpenAI_calls_openai_endpoint_with_default_model()
    {
        var fake = new FakeLlmHandler().Text("ok");
        var client = ChatClientFactory.Create(new AgentOptions { Provider = "OpenAI" }, "openai-key", new HttpClient(fake), maxRetries: 0);

        await client.GetResponseAsync(Hello);

        var req = Assert.Single(fake.Requests);
        Assert.Equal("api.openai.com", req.Uri.Host);
        Assert.EndsWith("/chat/completions", req.Uri.AbsolutePath);
        Assert.Equal("Bearer openai-key", req.Authorization);
        Assert.Equal("gpt-5-mini", req.Body.RootElement.GetProperty("model").GetString());
    }

    [Fact]
    public async Task Model_and_endpoint_can_be_overridden()
    {
        var fake = new FakeLlmHandler().Text("ok");
        var options = new AgentOptions { Provider = "OpenAI", Model = "my-model", Endpoint = "https://llm.example.test/v1" };
        var client = ChatClientFactory.Create(options, "k", new HttpClient(fake), maxRetries: 0);

        await client.GetResponseAsync(Hello);

        Assert.Equal("https://llm.example.test/v1/chat/completions", fake.Requests[0].Uri.ToString());
        Assert.Equal("my-model", fake.Requests[0].Body.RootElement.GetProperty("model").GetString());
    }

    [Fact]
    public void Reads_key_from_provider_env_var_name()
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["GEMINI_API_KEY"] = "g-key",
            ["SARVAM_API_KEY"] = "s-key",
            ["OPENAI_API_KEY"] = "o-key",
        }).Build();

        Assert.Equal("g-key", ChatClientFactory.ReadApiKey(config, new AgentOptions { Provider = "Gemini" }));
        Assert.Equal("s-key", ChatClientFactory.ReadApiKey(config, new AgentOptions { Provider = "Sarvam" }));
        Assert.Equal("o-key", ChatClientFactory.ReadApiKey(config, new AgentOptions { Provider = "OpenAI" }));
    }

    [Fact]
    public void Agent_ApiKey_setting_takes_precedence_over_env_var()
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Agent:ApiKey"] = "from-secrets",
            ["GEMINI_API_KEY"] = "from-env",
        }).Build();

        Assert.Equal("from-secrets", ChatClientFactory.ReadApiKey(config, new AgentOptions()));
    }

    // ---------- Fallback model (Gemini 503 "overloaded") ----------

    [Theory]
    [InlineData(System.Net.HttpStatusCode.ServiceUnavailable)]
    [InlineData(System.Net.HttpStatusCode.InternalServerError)]
    [InlineData(System.Net.HttpStatusCode.GatewayTimeout)]
    [InlineData(System.Net.HttpStatusCode.TooManyRequests)]   // main model's (per-model) quota used up
    public async Task Gemini_falls_back_to_lite_model_when_main_model_fails(System.Net.HttpStatusCode status)
    {
        var fake = new FakeLlmHandler().Error(status, "UNAVAILABLE").Text("from fallback");
        var client = ChatClientFactory.Create(new AgentOptions(), "k", new HttpClient(fake), maxRetries: 0);

        var response = await client.GetResponseAsync(Hello);

        Assert.Equal("from fallback", response.Text);
        Assert.Equal(2, fake.Requests.Count);
        Assert.Equal("gemini-3.8-flash", fake.Requests[0].Body.RootElement.GetProperty("model").GetString());
        Assert.Equal("gemini-3.5-flash-lite", fake.Requests[1].Body.RootElement.GetProperty("model").GetString());
    }

    [Fact]
    public async Task After_a_failure_the_fallback_model_is_used_directly_for_later_calls()
    {
        var fake = new FakeLlmHandler().Error(System.Net.HttpStatusCode.ServiceUnavailable, "UNAVAILABLE").Text("one").Text("two");
        var client = ChatClientFactory.Create(new AgentOptions(), "k", new HttpClient(fake), maxRetries: 0);

        await client.GetResponseAsync(Hello);
        var second = await client.GetResponseAsync(Hello);

        Assert.Equal("two", second.Text);
        var models = fake.Requests.Select(r => r.Body.RootElement.GetProperty("model").GetString()).ToList();
        Assert.Equal(["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.5-flash-lite"], models);
    }

    [Fact]
    public async Task Main_model_is_tried_again_after_the_cooldown()
    {
        var clock = new MutableClock(FixedClock.Default);
        var primaryHttp = new FakeLlmHandler().Error(System.Net.HttpStatusCode.ServiceUnavailable, "UNAVAILABLE");   // always 503
        var primary = ChatClientFactory.Create(new AgentOptions { FallbackModel = "none" }, "k", new HttpClient(primaryHttp), maxRetries: 0);
        var fallback = new StubChatClient(_ => new ChatResponse(new ChatMessage(ChatRole.Assistant, "fb")));
        var client = new ChatClientFactory.FallbackChatClient(primary, fallback, "lite", null, clock);

        await client.GetResponseAsync(Hello);                // primary fails -> fallback, cooldown starts
        await client.GetResponseAsync(Hello);                // within cooldown -> fallback only
        clock.Advance(ChatClientFactory.FallbackChatClient.Cooldown + TimeSpan.FromSeconds(1));
        await client.GetResponseAsync(Hello);                // cooldown over -> primary tried again

        Assert.Equal(2, primaryHttp.Requests.Count);
        Assert.Equal(3, fallback.Calls);
    }

    [Fact]
    public async Task Custom_fallback_model_is_used()
    {
        var fake = new FakeLlmHandler().Error(System.Net.HttpStatusCode.ServiceUnavailable, "UNAVAILABLE").Text("ok");
        var client = ChatClientFactory.Create(new AgentOptions { FallbackModel = "gemini-3.6-flash" }, "k", new HttpClient(fake), maxRetries: 0);

        await client.GetResponseAsync(Hello);

        Assert.Equal("gemini-3.6-flash", fake.Requests[1].Body.RootElement.GetProperty("model").GetString());
    }

    [Fact]
    public async Task Fallback_is_not_used_when_main_model_succeeds()
    {
        var fake = new FakeLlmHandler().Text("ok");
        var client = ChatClientFactory.Create(new AgentOptions(), "k", new HttpClient(fake), maxRetries: 0);

        await client.GetResponseAsync(Hello);

        Assert.Single(fake.Requests);
    }

    [Theory]
    [InlineData(System.Net.HttpStatusCode.Unauthorized)]
    [InlineData(System.Net.HttpStatusCode.Forbidden)]
    [InlineData(System.Net.HttpStatusCode.BadRequest)]
    public async Task Fallback_is_not_used_for_client_errors(System.Net.HttpStatusCode status)
    {
        var fake = new FakeLlmHandler().Error(status, "err").Text("should not be reached");
        var client = ChatClientFactory.Create(new AgentOptions(), "k", new HttpClient(fake), maxRetries: 0);

        await Assert.ThrowsAsync<System.ClientModel.ClientResultException>(() => client.GetResponseAsync(Hello));
        Assert.Single(fake.Requests);
    }

    [Fact]
    public async Task Quota_error_on_both_models_reaches_the_caller()
    {
        var fake = new FakeLlmHandler()
            .Error(System.Net.HttpStatusCode.TooManyRequests, "RESOURCE_EXHAUSTED")
            .Error(System.Net.HttpStatusCode.TooManyRequests, "RESOURCE_EXHAUSTED");
        var client = ChatClientFactory.Create(new AgentOptions(), "k", new HttpClient(fake), maxRetries: 0);

        var ex = await Assert.ThrowsAsync<System.ClientModel.ClientResultException>(() => client.GetResponseAsync(Hello));
        Assert.Equal(429, ex.Status);   // ChatAgent turns this into the "rate-limiting / out of quota" message
        Assert.Equal(2, fake.Requests.Count);
    }

    [Theory]
    [InlineData("Gemini", "none")]   // explicitly disabled
    [InlineData("OpenAI", "")]       // provider has no default fallback
    public async Task No_fallback_when_disabled_or_not_defined(string provider, string fallback)
    {
        var fake = new FakeLlmHandler().Error(System.Net.HttpStatusCode.ServiceUnavailable, "UNAVAILABLE").Text("unreachable");
        var client = ChatClientFactory.Create(new AgentOptions { Provider = provider, FallbackModel = fallback }, "k", new HttpClient(fake), maxRetries: 0);

        await Assert.ThrowsAsync<System.ClientModel.ClientResultException>(() => client.GetResponseAsync(Hello));
        Assert.Single(fake.Requests);
    }

    [Fact]
    public async Task Sdk_retries_overloaded_requests_before_giving_up()
    {
        var fake = new FakeLlmHandler().Error(System.Net.HttpStatusCode.ServiceUnavailable, "UNAVAILABLE").Text("ok after retry");
        var client = ChatClientFactory.Create(new AgentOptions { FallbackModel = "none" }, "k", new HttpClient(fake), maxRetries: 1);

        var response = await client.GetResponseAsync(Hello);

        Assert.Equal("ok after retry", response.Text);
        Assert.Equal(2, fake.Requests.Count);
        Assert.All(fake.Requests, r => Assert.Equal("gemini-3.8-flash", r.Body.RootElement.GetProperty("model").GetString()));
    }

    // ---------- Negative ----------

    [Fact]
    public void Unknown_provider_throws()
    {
        var ex = Assert.Throws<InvalidOperationException>(() => ChatClientFactory.Resolve("Mistral"));
        Assert.Contains("Unknown Agent:Provider", ex.Message);
    }

    [Theory]
    [InlineData("Gemini", "GEMINI_API_KEY")]
    [InlineData("Sarvam", "SARVAM_API_KEY")]
    [InlineData("OpenAI", "OPENAI_API_KEY")]
    public async Task Missing_key_gives_client_that_explains_which_key_to_set(string provider, string envVar)
    {
        var client = ChatClientFactory.Create(new AgentOptions { Provider = provider }, apiKey: "  ");

        var ex = await Assert.ThrowsAsync<AgentNotConfiguredException>(() => client.GetResponseAsync(Hello));
        Assert.Contains(envVar, ex.Message);
    }

    [Fact]
    public void Missing_key_returns_null_when_nothing_configured()
    {
        Assert.Null(ChatClientFactory.ReadApiKey(new ConfigurationBuilder().Build(), new AgentOptions()));
    }
}
