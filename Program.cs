using ClinicFlowerAgent.Agents;
using ClinicFlowerAgent.Services;
using ClinicFlowerAgent.Tools;

var builder = WebApplication.CreateBuilder(args);

builder.Services.Configure<OllamaOptions>(builder.Configuration.GetSection("Ollama"));
builder.Services.AddHttpClient<OllamaChatClient>();
builder.Services.AddSingleton<ClinicService>();
builder.Services.AddSingleton<FlowerService>();
builder.Services.AddSingleton<ClinicTools>();
builder.Services.AddSingleton<FlowerTools>();
builder.Services.AddScoped<MainAgent>();

var app = builder.Build();

app.UseDefaultFiles();
app.UseStaticFiles();

app.MapGet("/health", () => Results.Ok(new { status = "healthy" }));

app.MapPost("/api/agent/chat", async (ChatRequest request, MainAgent agent, CancellationToken ct) =>
{
    if (string.IsNullOrWhiteSpace(request.Message))
        return Results.BadRequest(new { error = "Message is required." });

    try
    {
        var result = await agent.ChatAsync(request.Message, ct);
        return Results.Ok(result);
    }
    catch (HttpRequestException)
    {
        return Results.Json(
            new { error = "Ollama is unavailable. Start Ollama and ensure the configured model is installed." },
            statusCode: 503);
    }
});

app.MapGet("/api/clinic/doctors", (ClinicService clinic) => Results.Ok(clinic.GetDoctors()));
app.MapGet("/api/flowers", (FlowerService flowers) => Results.Ok(flowers.GetProducts()));

app.Run();

public sealed record ChatRequest(string Message);
