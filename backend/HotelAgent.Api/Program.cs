using HotelAgent.Api.Data;
using HotelAgent.Api.Models;
using HotelAgent.Api.Options;
using HotelAgent.Api.Services;

var builder = WebApplication.CreateBuilder(args);

builder.Services.Configure<AiOptions>(builder.Configuration.GetSection(AiOptions.SectionName));
builder.Services.AddHttpClient();
builder.Services.AddSingleton<HotelDatabaseService>();
builder.Services.AddSingleton<SmartFallbackAgent>();
builder.Services.AddSingleton<HotelAgentService>();

builder.Services.AddCors(options =>
{
    options.AddPolicy("AngularDev", policy =>
    {
        policy.WithOrigins("http://localhost:4200", "http://127.0.0.1:4200")
              .AllowAnyHeader()
              .AllowAnyMethod();
    });
});

builder.Services.AddOpenApi();

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}

app.UseCors("AngularDev");

// Try initializing PostgreSQL tables & seed data on startup without crashing if creds aren't set yet
using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<HotelDatabaseService>();
    var logger = scope.ServiceProvider.GetRequiredService<ILogger<Program>>();
    try
    {
        await db.EnsureInitializedAsync();
    }
    catch (Exception ex)
    {
        logger.LogWarning("Database auto-init skipped on startup: {Message}. Update ConnectionStrings:DefaultConnection in appsettings.json.", ex.Message);
    }
}

app.MapGet("/api/health", async (HotelDatabaseService db, HotelAgentService agent, CancellationToken ct) =>
{
    var (ok, message) = await db.CheckHealthAsync(ct);
    return Results.Ok(new
    {
        status = ok ? "healthy" : "degraded",
        databaseConnected = ok,
        databaseMessage = message,
        agentMode = agent.GetActiveModeSummary()
    });
});

app.MapGet("/api/hotels", async (string? location, HotelDatabaseService db, CancellationToken ct) =>
{
    var hotels = await db.SearchHotelsAsync(location, ct);
    return Results.Ok(hotels);
});

app.MapGet("/api/bookings", async (string? guestName, HotelDatabaseService db, CancellationToken ct) =>
{
    var json = await db.GetBookingsJsonAsync(guestName, ct);
    return Results.Content(json, "application/json");
});

app.MapPost("/api/chat", async (ChatRequest request, HotelAgentService agent, CancellationToken ct) =>
{
    if (string.IsNullOrWhiteSpace(request.Message))
    {
        return Results.BadRequest(new { error = "Message cannot be empty." });
    }

    var sessionId = string.IsNullOrWhiteSpace(request.SessionId)
        ? Guid.NewGuid().ToString("N")
        : request.SessionId.Trim();

    try
    {
        var response = await agent.ProcessMessageAsync(sessionId, request.Message, ct);
        return Results.Ok(response);
    }
    catch (Exception ex)
    {
        return Results.Ok(new ChatResponse(
            sessionId,
            $"Database or agent error: {ex.Message}\n\nPlease verify PostgreSQL is running and ConnectionStrings:DefaultConnection in appsettings.json matches your pgAdmin credentials.",
            "Error"));
    }
});

app.Run();
