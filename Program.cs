using BookingAgent.Abstractions;
using BookingAgent.Agent;
using BookingAgent.Providers;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddHttpClient<AnthropicClient>(c => c.Timeout = TimeSpan.FromSeconds(60));
builder.Services.AddSingleton<SessionStore>();
builder.Services.AddSingleton<InMemoryBookingStore>();
builder.Services.AddSingleton<HealthcareProvider>();
builder.Services.AddSingleton<FlowerProvider>();

// Pick the domain per deployment via config: "Healthcare" or "Flowers".
builder.Services.AddSingleton<IBookingProvider>(sp =>
    builder.Configuration["Agent:Domain"] switch
    {
        "Flowers" => sp.GetRequiredService<FlowerProvider>(),
        _ => sp.GetRequiredService<HealthcareProvider>(),
    });
builder.Services.AddSingleton<AgentService>();

var app = builder.Build();

app.MapPost("/chat", async (ChatRequest req, HttpContext http, AgentService agent, CancellationToken ct) =>
{
    // DEMO ONLY: in production take the user id from the validated JWT (http.User), never from the client body.
    var userId = http.Request.Headers["X-User-Id"].FirstOrDefault();
    if (string.IsNullOrWhiteSpace(userId)) return Results.Unauthorized();
    if (string.IsNullOrWhiteSpace(req.Message) || req.Message.Length > 2000) return Results.BadRequest("Invalid message.");

    var reply = await agent.RunAsync(new UserContext(userId), req.SessionId ?? "default", req.Message, ct);
    return Results.Ok(new { reply });
});

app.MapGet("/health", () => "ok");
app.Run();

record ChatRequest(string Message, string? SessionId);
