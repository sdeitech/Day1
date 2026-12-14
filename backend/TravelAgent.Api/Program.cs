using System.Text.Json;
using System.Text.Json.Serialization;
using TravelAgent.Api.Services;
using TravelAgent.Api.Services.Agent;
using TravelAgent.Api.Services.Providers;

var builder = WebApplication.CreateBuilder(args);

builder.Services
    .AddControllers()
    .AddJsonOptions(o => o.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase)));

builder.Services.AddMemoryCache();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

// ---- Data providers (swap the mocks for real APIs later — nothing else changes) ----
builder.Services.AddSingleton<IFlightProvider, MockFlightProvider>();
builder.Services.AddSingleton<IHotelProvider, MockHotelProvider>();
builder.Services.AddHttpClient<IWeatherService, WeatherService>(c => c.Timeout = TimeSpan.FromSeconds(6));

// ---- Recommendation engine + AI agent ----
builder.Services.AddScoped<IRecommendationEngine, RecommendationEngine>();
builder.Services.Configure<AnthropicOptions>(builder.Configuration.GetSection(AnthropicOptions.Section));
builder.Services.AddHttpClient<ClaudeClient>(c => c.Timeout = TimeSpan.FromSeconds(120));
builder.Services.AddScoped<AgentTools>();
builder.Services.AddScoped<TravelAgentService>();

// ---- CORS for the Angular dev server (the dev proxy makes this optional) ----
var allowedOrigins = builder.Configuration.GetSection("Cors:Origins").Get<string[]>() ?? new[] { "http://localhost:4200" };
builder.Services.AddCors(o => o.AddPolicy("frontend", p => p.WithOrigins(allowedOrigins).AllowAnyHeader().AllowAnyMethod()));

var app = builder.Build();
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseCors("frontend");
app.MapControllers();
app.MapGet("/api/health", () => Results.Ok(new { status = "ok", time = DateTime.UtcNow }));

app.Run();
