using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Threading.RateLimiting;
using Agent.API.Endpoints;
using Agent.API.Hubs;
using Agent.API.Infrastructure;
using Agent.Application;
using Agent.Application.Abstractions;
using Agent.Clinic;
using Agent.Flourish;
using Agent.Flourish.Integration;
using Agent.Infrastructure;
using Agent.Infrastructure.Persistence;
using Agent.Shared.Common;
using Azure.Identity;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;
using Serilog;

var builder = WebApplication.CreateBuilder(args);

// ---------------- Configuration & secrets ----------------
// Local: dotnet user-secrets (loaded automatically in Development). Deployed: Azure Key Vault via managed identity.
if (builder.Configuration["KeyVault:Uri"] is { Length: > 0 } vaultUri)
    builder.Configuration.AddAzureKeyVault(new Uri(vaultUri), new DefaultAzureCredential());

// ---------------- Logging & telemetry ----------------
builder.Host.UseSerilog((context, services, logger) => logger
    .ReadFrom.Configuration(context.Configuration)
    .Enrich.FromLogContext()
    .Enrich.WithProperty("Application", "Agent.API")
    .WriteTo.Console(outputTemplate: "[{Timestamp:HH:mm:ss} {Level:u3}] {Message:lj} {CorrelationId}{NewLine}{Exception}"));

var otlp = builder.Configuration["OpenTelemetry:OtlpEndpoint"];
builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService("agent-platform-api"))
    .WithTracing(t =>
    {
        t.AddSource(PlatformConstants.ActivitySourceName).AddAspNetCoreInstrumentation().AddHttpClientInstrumentation();
        if (!string.IsNullOrWhiteSpace(otlp)) t.AddOtlpExporter(o => o.Endpoint = new Uri(otlp));
    })
    .WithMetrics(m =>
    {
        m.AddAspNetCoreInstrumentation().AddHttpClientInstrumentation();
        if (!string.IsNullOrWhiteSpace(otlp)) m.AddOtlpExporter(o => o.Endpoint = new Uri(otlp));
    });

// ---------------- Platform services ----------------
builder.Services.AddAgentApplication(builder.Configuration);
builder.Services.AddAgentInfrastructure(builder.Configuration);
builder.Services.AddClinicAgent(builder.Configuration);      // agent modules: adding an agent = one line + its module
builder.Services.AddFlourishAgent(builder.Configuration);

builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<PrincipalHolder>();
builder.Services.AddScoped<ICurrentUser, CurrentUser>();
builder.Services.AddExceptionHandler<ProblemExceptionHandler>();
builder.Services.AddProblemDetails();
builder.Services.AddOpenApi();
builder.Services.AddSignalR(o => o.MaximumReceiveMessageSize = 32 * 1024);
builder.Services.AddHealthChecks().AddDbContextCheck<AgentDbContext>("database");
builder.Services.ConfigureHttpJsonOptions(o =>
{
    o.SerializerOptions.Converters.Add(new System.Text.Json.Serialization.JsonStringEnumConverter());
    o.SerializerOptions.DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull;
});

// ---------------- Development-only generated secrets ----------------
var auth = builder.Configuration.GetSection(AuthOptions.Section).Get<AuthOptions>() ?? new AuthOptions();
if (builder.Environment.IsDevelopment())
{
    if (string.IsNullOrWhiteSpace(auth.SigningKey)) auth.SigningKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(64));
    if (string.IsNullOrWhiteSpace(builder.Configuration[$"{FlourishOptions.Section}:WebhookSecret"]))
        builder.Services.PostConfigure<FlourishOptions>(o => o.WebhookSecret ??= Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
}
else if (auth.Mode.Equals("Development", StringComparison.OrdinalIgnoreCase))
{
    throw new InvalidOperationException("Auth:Mode 'Development' is only allowed in the Development environment. Configure Auth:Mode=Oidc with an Authority.");
}
builder.Services.Configure<AuthOptions>(o =>
{
    builder.Configuration.GetSection(AuthOptions.Section).Bind(o);
    o.SigningKey = auth.SigningKey;
});

// ---------------- Authentication & authorization ----------------
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o =>
{
    if (auth.Mode.Equals("Oidc", StringComparison.OrdinalIgnoreCase))
    {
        o.Authority = auth.Authority ?? throw new InvalidOperationException("Auth:Authority is required for OIDC.");
        o.Audience = auth.Audience;
        o.TokenValidationParameters.RoleClaimType = "roles";
    }
    else
    {
        o.TokenValidationParameters = new TokenValidationParameters
        {
            ValidIssuer = auth.Issuer, ValidAudience = auth.Audience,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(auth.SigningKey!)),
            ValidateIssuer = true, ValidateAudience = true, ValidateLifetime = true, ValidateIssuerSigningKey = true,
            ClockSkew = TimeSpan.FromMinutes(1), RoleClaimType = ClaimTypes.Role, NameClaimType = ClaimTypes.Name,
        };
    }
    o.MapInboundClaims = false;
    // SignalR (WebSockets) cannot send headers: accept the token from the query string for the hub only.
    o.Events = new JwtBearerEvents
    {
        OnMessageReceived = context =>
        {
            if (context.HttpContext.Request.Path.StartsWithSegments("/hubs") && context.Request.Query["access_token"] is { Count: > 0 } token)
                context.Token = token;
            return Task.CompletedTask;
        },
    };
});
builder.Services.AddAuthorizationBuilder()
    .AddPolicy(Policies.Customer, p => p.RequireAuthenticatedUser().RequireClaim(PlatformConstants.TenantClaim).RequireRole(Roles.Customer, Roles.Admin, Roles.Staff))
    .AddPolicy(Policies.Admin, p => p.RequireAuthenticatedUser().RequireClaim(PlatformConstants.TenantClaim).RequireRole(Roles.Admin));

// ---------------- Rate limiting ----------------
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    static string Partition(HttpContext c) => c.User.FindFirst(ClaimTypes.NameIdentifier)?.Value ?? c.Connection.RemoteIpAddress?.ToString() ?? "anon";
    o.AddPolicy("chat", c => RateLimitPartition.GetFixedWindowLimiter(Partition(c), _ => new FixedWindowRateLimiterOptions { PermitLimit = 60, Window = TimeSpan.FromMinutes(1) }));
    o.AddPolicy("admin", c => RateLimitPartition.GetFixedWindowLimiter(Partition(c), _ => new FixedWindowRateLimiterOptions { PermitLimit = 300, Window = TimeSpan.FromMinutes(1) }));
    o.AddPolicy("auth", c => RateLimitPartition.GetFixedWindowLimiter(c.Connection.RemoteIpAddress?.ToString() ?? "anon", _ => new FixedWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromMinutes(1) }));
    o.AddPolicy("webhook", c => RateLimitPartition.GetFixedWindowLimiter(c.Connection.RemoteIpAddress?.ToString() ?? "anon", _ => new FixedWindowRateLimiterOptions { PermitLimit = 120, Window = TimeSpan.FromMinutes(1) }));
});

// ---------------- CORS ----------------
var origins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [];
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.WithOrigins(origins).AllowAnyHeader()
    .WithMethods("GET", "POST", "PUT", "DELETE").AllowCredentials().WithExposedHeaders(PlatformConstants.CorrelationIdHeader)));

var app = builder.Build();

// ---------------- Safety guard: mock integrations must never run in Production ----------------
if (app.Environment.IsProduction())
{
    var mocks = app.Services.GetServices<IAgent>().Where(a => a.UsesMockIntegrations).Select(a => a.AgentType).ToList();
    if (mocks.Count > 0)
        throw new InvalidOperationException($"Mock integrations are enabled in Production for: {string.Join(", ", mocks)}. Configure live adapters.");
}

if (app.Configuration.GetValue("Database:SeedOnStartup", app.Environment.IsDevelopment()))
    await DbSeeder.SeedAsync(app.Services, applyMigrations: app.Configuration.GetValue("Database:ApplyMigrations", true));

app.UseExceptionHandler();
app.UseCorrelationId();
app.UseSerilogRequestLogging();
app.UseSecurityHeaders();
if (!app.Environment.IsDevelopment())
{
    app.UseHsts();
    app.UseHttpsRedirection();
}
app.UseCors();
app.UseAuthentication();
app.UseTenantResolution();
app.UseAuthorization();
app.UseRateLimiter();

if (app.Environment.IsDevelopment()) app.MapOpenApi();
app.MapHealthChecks("/health").AllowAnonymous();
app.MapAuthEndpoints();
app.MapChatEndpoints();
app.MapAdminEndpoints();
app.MapPaymentEndpoints();
app.MapHub<ChatHub>("/hubs/chat");

app.Run();

/// <summary>Exposed for WebApplicationFactory integration tests.</summary>
public partial class Program;
