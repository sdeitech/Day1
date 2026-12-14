using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using OllamaSharp;
using SupportAgent.Components;
using SupportAgent.Data;
using SupportAgent.Services;

var builder = WebApplication.CreateBuilder(args);
var config = builder.Configuration;

builder.Services.AddRazorComponents().AddInteractiveServerComponents();
builder.Services.AddCascadingAuthenticationState();
builder.Services.AddAuthorizationBuilder().SetFallbackPolicy(new Microsoft.AspNetCore.Authorization.AuthorizationPolicyBuilder()
    .RequireAuthenticatedUser().Build());
var authority = config["Authentication:Authority"];
var clientId = config["Authentication:ClientId"];
var clientSecret = config["Authentication:ClientSecret"];

var hasOidcConfiguration =
    !string.IsNullOrWhiteSpace(authority) &&
    !string.IsNullOrWhiteSpace(clientId) &&
    !string.IsNullOrWhiteSpace(clientSecret);

// Production must use a real identity provider. Development can use the
// local demo-login endpoints without Auth0 credentials.
if (!builder.Environment.IsDevelopment() && !hasOidcConfiguration)
{
    throw new InvalidOperationException(
        "Authentication:Authority, Authentication:ClientId and Authentication:ClientSecret must be configured outside Development.");
}

var authentication = builder.Services.AddAuthentication(options =>
{
    options.DefaultScheme = CookieAuthenticationDefaults.AuthenticationScheme;
    options.DefaultAuthenticateScheme = CookieAuthenticationDefaults.AuthenticationScheme;
    options.DefaultSignInScheme = CookieAuthenticationDefaults.AuthenticationScheme;
    options.DefaultChallengeScheme = hasOidcConfiguration
        ? OpenIdConnectDefaults.AuthenticationScheme
        : CookieAuthenticationDefaults.AuthenticationScheme;
});

authentication.AddCookie(options =>
{
    options.LoginPath = "/login";
    options.AccessDeniedPath = "/access-denied";
    options.Cookie.Name = "SupportAgent.Auth";
    options.Cookie.HttpOnly = true;
    options.Cookie.SecurePolicy = CookieSecurePolicy.Always;
    options.Cookie.SameSite = SameSiteMode.Lax;
    options.ExpireTimeSpan = TimeSpan.FromHours(8);
    options.SlidingExpiration = true;
});

if (hasOidcConfiguration)
{
    authentication.AddOpenIdConnect(OpenIdConnectDefaults.AuthenticationScheme, options =>
    {
        options.Authority = authority;
        options.ClientId = clientId;
        options.ClientSecret = clientSecret;
        options.ResponseType = "code";
        options.UsePkce = true;
        options.SaveTokens = false;
        options.GetClaimsFromUserInfoEndpoint = true;
        options.Scope.Clear();
        options.Scope.Add("openid");
        options.Scope.Add("profile");
        options.TokenValidationParameters.NameClaimType = "name";
        options.TokenValidationParameters.RoleClaimType = "role";
        options.MapInboundClaims = false;
    });
}

var dbPath = config["Database:Path"] ?? "data/supportagent.db";
var fullDbPath = Path.GetFullPath(dbPath);
Directory.CreateDirectory(Path.GetDirectoryName(fullDbPath)!);
var databaseProvider = config["Database:Provider"] ?? "Sqlite";
builder.Services.AddDbContextFactory<SupportDbContext>(options =>
{
    if (databaseProvider.Equals("SqlServer", StringComparison.OrdinalIgnoreCase))
    {
        var connectionString = config.GetConnectionString("SupportAgent");
        if (string.IsNullOrWhiteSpace(connectionString))
            throw new InvalidOperationException("ConnectionStrings:SupportAgent is required when Database:Provider=SqlServer.");
        options.UseSqlServer(connectionString, sql => sql.EnableRetryOnFailure(5, TimeSpan.FromSeconds(10), null));
    }
    else options.UseSqlite($"Data Source={fullDbPath};Cache=Shared");
});
builder.Services.AddScoped<OrderRepository>();
builder.Services.AddScoped<ApprovalStore>();
builder.Services.AddScoped<ConversationStore>();
builder.Services.AddScoped<AgentService>();