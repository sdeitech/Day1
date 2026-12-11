using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using BookingAgent.Core.Agent;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace BookingAgent.Tests;

public sealed class ApiFactory : WebApplicationFactory<Program>
{
    public FakeAi Ai { get; } = new();
    private readonly string _dbFile = Path.Combine(Path.GetTempPath(), $"bookingagent-test-{Guid.NewGuid():N}.db");

    public ApiFactory()
    {
        // Program.cs reads these while building, so they must be real environment variables.
        Environment.SetEnvironmentVariable("Jwt__Key", "test-only-signing-key-0123456789-abcdef");
        Environment.SetEnvironmentVariable("ConnectionStrings__Default", $"Data Source={_dbFile}");
    }

    protected override void ConfigureWebHost(Microsoft.AspNetCore.Hosting.IWebHostBuilder builder)
        => builder.ConfigureTestServices(s => s.AddSingleton<IAiChatClient>(Ai));

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        try { File.Delete(_dbFile); } catch (IOException) { /* temp file; the OS will clean it */ }
    }
}

[CollectionDefinition("api")]
public sealed class ApiCollection : ICollectionFixture<ApiFactory>;

[Collection("api")]
public class ApiTests
{
    private readonly ApiFactory _factory;

    public ApiTests(ApiFactory factory) => _factory = factory;

    private async Task<HttpClient> LoginAsync(string name)
    {
        var client = _factory.CreateClient();
        var res = await client.PostAsJsonAsync("/api/auth/dev-login", new { displayName = name });
        res.EnsureSuccessStatusCode();
        var token = (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    [Fact]
    public async Task Requests_without_a_token_are_rejected()
    {
        var res = await _factory.CreateClient().PostAsync("/api/agent/conversations", null);
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
    }

    [Fact]
    public async Task A_forged_token_is_rejected()
    {
        var client = _factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "not.a.token");
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PostAsync("/api/agent/conversations", null)).StatusCode);
    }

    [Fact]
    public async Task Full_round_trip_for_a_logged_in_user()
    {
        var client = await LoginAsync("Alice");
        var start = await client.PostAsync("/api/agent/conversations", null);
        Assert.Equal(HttpStatusCode.Created, start.StatusCode);
        var id = (await start.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("conversationId").GetString();

        _factory.Ai.Enqueue(FakeAi.Text("Hello Alice!"));
        var res = await client.PostAsJsonAsync($"/api/agent/conversations/{id}/messages", new { text = "hi" });

        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Equal("Hello Alice!", (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("text").GetString());
    }

    [Fact]
    public async Task Another_user_gets_404_for_my_conversation()
    {
        var alice = await LoginAsync("Alice Owner");
        var id = (await (await alice.PostAsync("/api/agent/conversations", null)).Content.ReadFromJsonAsync<JsonElement>())
            .GetProperty("conversationId").GetString();

        var bob = await LoginAsync("Bob Intruder");
        var res = await bob.GetAsync($"/api/agent/conversations/{id}");

        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        var problem = await res.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("NOT_FOUND", problem.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Empty_message_returns_400()
    {
        var client = await LoginAsync("Carol");
        var id = (await (await client.PostAsync("/api/agent/conversations", null)).Content.ReadFromJsonAsync<JsonElement>())
            .GetProperty("conversationId").GetString();

        var res = await client.PostAsJsonAsync($"/api/agent/conversations/{id}/messages", new { text = "" });

        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
    }

    [Fact]
    public async Task AI_outage_is_a_503_with_a_typed_code_and_no_internals()
    {
        var client = await LoginAsync("Dave");
        var id = (await (await client.PostAsync("/api/agent/conversations", null)).Content.ReadFromJsonAsync<JsonElement>())
            .GetProperty("conversationId").GetString();

        _factory.Ai.EnqueueFailure(new BookingAgent.Core.Common.AiUnavailableException("down", new Exception("secret internal detail")));
        var res = await client.PostAsJsonAsync($"/api/agent/conversations/{id}/messages", new { text = "hi" });

        Assert.Equal(HttpStatusCode.ServiceUnavailable, res.StatusCode);
        var body = await res.Content.ReadAsStringAsync();
        Assert.Contains("AI_UNAVAILABLE", body);
        Assert.DoesNotContain("secret internal detail", body);
    }
}

[Collection("api")]
public class ApiGuardrailTests
{
    private readonly ApiFactory _factory;

    public ApiGuardrailTests(ApiFactory factory) => _factory = factory;

    private async Task<HttpClient> LoginAsync(string name)
    {
        var client = _factory.CreateClient();
        var res = await client.PostAsJsonAsync("/api/auth/dev-login", new { displayName = name });
        res.EnsureSuccessStatusCode();
        var token = (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    [Fact]
    public async Task Responses_carry_defensive_headers()
    {
        var res = await _factory.CreateClient().GetAsync("/api/agent/conversations/" + Guid.NewGuid());

        Assert.Equal("nosniff", res.Headers.GetValues("X-Content-Type-Options").Single());
        Assert.Equal("DENY", res.Headers.GetValues("X-Frame-Options").Single());
        Assert.Equal("no-store", res.Headers.GetValues("Cache-Control").Single());
    }

    [Fact]
    public async Task Dev_login_does_not_exist_outside_development()
    {
        using var prod = _factory.WithWebHostBuilder(b => b.UseEnvironment("Production"));
        var res = await prod.CreateClient().PostAsJsonAsync("/api/auth/dev-login", new { displayName = "Mallory" });
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
    }

    [Fact]
    public async Task A_burst_of_requests_from_one_user_is_rate_limited()
    {
        var client = await LoginAsync("Burst User");
        var statuses = new List<HttpStatusCode>();
        for (var i = 0; i < 32; i++)
            statuses.Add((await client.PostAsync("/api/agent/conversations", null)).StatusCode);

        Assert.Equal(30, statuses.Count(s => s == HttpStatusCode.Created));
        Assert.Contains(HttpStatusCode.TooManyRequests, statuses);
    }

    [Fact]
    public async Task One_users_burst_does_not_limit_another_user()
    {
        var noisy = await LoginAsync("Noisy Neighbour");
        for (var i = 0; i < 32; i++) await noisy.PostAsync("/api/agent/conversations", null);

        var calm = await LoginAsync("Calm Neighbour");
        Assert.Equal(HttpStatusCode.Created, (await calm.PostAsync("/api/agent/conversations", null)).StatusCode);
    }

    [Fact]
    public async Task Malformed_json_returns_400_without_internals()
    {
        var client = await LoginAsync("Json Breaker");
        var id = (await (await client.PostAsync("/api/agent/conversations", null)).Content.ReadFromJsonAsync<JsonElement>())
            .GetProperty("conversationId").GetString();

        var res = await client.PostAsync($"/api/agent/conversations/{id}/messages",
            new StringContent("{ not json", System.Text.Encoding.UTF8, "application/json"));

        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.DoesNotContain("Exception", await res.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Over_long_text_returns_400()
    {
        var client = await LoginAsync("Long Winded");
        var id = (await (await client.PostAsync("/api/agent/conversations", null)).Content.ReadFromJsonAsync<JsonElement>())
            .GetProperty("conversationId").GetString();

        var res = await client.PostAsJsonAsync($"/api/agent/conversations/{id}/messages", new { text = new string('x', 2001) });

        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
    }

    [Fact]
    public async Task Emergency_text_gets_guidance_over_http_without_calling_the_model()
    {
        var client = await LoginAsync("Worried Person");
        var id = (await (await client.PostAsync("/api/agent/conversations", null)).Content.ReadFromJsonAsync<JsonElement>())
            .GetProperty("conversationId").GetString();

        var res = await client.PostAsJsonAsync($"/api/agent/conversations/{id}/messages", new { text = "I have chest pain" });

        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var body = await res.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(body.GetProperty("isEmergency").GetBoolean());
        Assert.Contains("emergency number", body.GetProperty("text").GetString());
    }

    [Fact]
    public async Task Invalid_conversation_id_format_is_not_routed()
    {
        var client = await LoginAsync("Path Prober");
        var res = await client.GetAsync("/api/agent/conversations/not-a-guid");
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
    }
}
