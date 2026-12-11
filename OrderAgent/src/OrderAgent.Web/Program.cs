using System.Text.Json.Serialization;
using Anthropic;
using OrderAgent.Web.Agent;
using OrderAgent.Web.Data;
using OrderAgent.Web.Infrastructure;

var builder = WebApplication.CreateBuilder(args);

// ---------- Configuration ----------
builder.Services.Configure<AgentOptions>(builder.Configuration.GetSection(AgentOptions.Section));

// ---------- Claude client ----------
// Credentials: "Anthropic:ApiKey" (user-secrets / appsettings) or the ANTHROPIC_API_KEY env var.
// Created on first use, so the app and UI start even without a key.
builder.Services.AddSingleton(_ =>
{
    var apiKey = builder.Configuration["Anthropic:ApiKey"];
    return string.IsNullOrWhiteSpace(apiKey) ? new AnthropicClient() : new AnthropicClient { ApiKey = apiKey };
});

// ---------- App services ----------
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<IOrderStore, InMemoryOrderStore>();   // swap for an EF Core store in production
builder.Services.AddSingleton<OrderTools>();
builder.Services.AddSingleton<IConversationStore, InMemoryConversationStore>();
builder.Services.AddSingleton<OrderAgentService>();
builder.Services.AddSingleton<LocalOrderAgentService>();

// Pick the agent: built-in (no key needed) by default, Claude when configured.
var mode = (builder.Configuration["Agent:Mode"] ?? "local").ToLowerInvariant();
var useClaude = mode == "claude" || (mode == "auto" && CredentialCheck.IsConfigured(builder.Configuration));
builder.Services.AddSingleton<IOrderAgentService>(sp => useClaude
    ? sp.GetRequiredService<OrderAgentService>()
    : sp.GetRequiredService<LocalOrderAgentService>());

// ---------- Web ----------
builder.Services.AddControllers()
    .AddJsonOptions(o => o.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter()));
builder.Services.AddProblemDetails();
builder.Services.AddExceptionHandler<ApiExceptionHandler>();

var app = builder.Build();

app.UseExceptionHandler();
app.UseDefaultFiles();   // serves wwwroot/index.html at "/"
app.UseStaticFiles();
app.MapControllers();
app.MapGet("/health", () => Results.Ok(new { status = "ok" }));

app.Logger.LogInformation("Order Agent running with the {Agent} agent. Open http://localhost:5110",
    useClaude ? "Claude AI" : "built-in (offline)");

app.Run();

// Exposed for integration tests (WebApplicationFactory<Program>).
public partial class Program;
