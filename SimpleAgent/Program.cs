using System.Threading.RateLimiting;
using Microsoft.Extensions.Options;
using SimpleAgent.Agent;
using SimpleAgent.Agent.Guardrails;
using SimpleAgent.Agent.Tools;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddRazorPages();

// ---- Agent wiring ----
builder.Services.Configure<AgentOptions>(builder.Configuration.GetSection(AgentOptions.SectionName));

// LLM client for the provider in Agent:Provider ("Gemini", "Sarvam" or "OpenAI").
// Key comes from GEMINI_API_KEY / SARVAM_API_KEY / OPENAI_API_KEY, or `dotnet user-secrets set Agent:ApiKey ...`.
// Never put the key in appsettings.json.
builder.Services.AddSingleton(sp =>
{
    var options = sp.GetRequiredService<IOptions<AgentOptions>>().Value;
    return ChatClientFactory.Create(
        options,
        ChatClientFactory.ReadApiKey(builder.Configuration, options),
        logger: sp.GetRequiredService<ILoggerFactory>().CreateLogger("LLM"));
});

builder.Services.AddSingleton(TimeProvider.System);

// HTTP client for the Open-Meteo weather API (free, no key). Short timeout so a slow
// weather service can't stall the chat.
builder.Services.AddHttpClient(WeatherTool.HttpClientName, c =>
{
    c.Timeout = TimeSpan.FromSeconds(10);
    c.DefaultRequestHeaders.UserAgent.ParseAdd("SimpleAgent/1.0");
});
builder.Services.AddSingleton<ConversationStore>();
builder.Services.AddSingleton<BookingStore>();
builder.Services.AddSingleton<InputGuardrail>();
builder.Services.AddSingleton<OutputGuardrail>();

// Tools: register a new IAgentTool here and the agent picks it up automatically.
builder.Services.AddSingleton<IAgentTool, DateTimeTool>();
builder.Services.AddSingleton<IAgentTool, WeatherTool>();
builder.Services.AddSingleton<IAgentTool, CreateBookingTool>();
builder.Services.AddSingleton<IAgentTool, ListBookingsTool>();
builder.Services.AddSingleton<IAgentTool, CancelBookingTool>();

builder.Services.AddSingleton<ChatAgent>();

// Guardrail: per-client rate limit on chat requests (protects cost and the upstream API).
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("chat", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Request.Cookies["agent-cid"] ?? ctx.Connection.RemoteIpAddress?.ToString() ?? "anon",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 15, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
});

var app = builder.Build();

if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/Error");
    app.UseHsts();
}

app.UseHttpsRedirection();
app.UseRouting();
app.UseRateLimiter();
app.UseAuthorization();

app.MapStaticAssets();
app.MapRazorPages().WithStaticAssets();

app.Run();
