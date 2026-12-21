using AgenticForecast.Api.Agents;
using AgenticForecast.Api.Agents.Core;
using AgenticForecast.Api.Agents.Specialists;
using AgenticForecast.Api.Configuration;
using AgenticForecast.Api.Domain.Ess;
using AgenticForecast.Api.Domain.Hss;
using AgenticForecast.Api.Llm;
using System.Text.Json;
using System.Threading.Channels;

var builder = WebApplication.CreateBuilder(args);

// ---- configuration
builder.Services.Configure<LlmOptions>(builder.Configuration.GetSection(LlmOptions.SectionName));
builder.Services.Configure<AgentOptions>(builder.Configuration.GetSection(AgentOptions.SectionName));
builder.Services.Configure<DataOptions>(builder.Configuration.GetSection(DataOptions.SectionName));

// ---- LLM (Groq, OpenAI-compatible)
builder.Services.AddHttpClient<ILlmClient, OpenAiCompatibleLlmClient>();

// ---- deterministic domain services (load CSVs once)
builder.Services.AddSingleton<HssService>();
builder.Services.AddSingleton<EssService>();

// ---- agents
builder.Services.AddSingleton<ISpecialistAgent, DataQualityAgent>();
builder.Services.AddSingleton<ISpecialistAgent, HssRiskAgent>();
builder.Services.AddSingleton<ISpecialistAgent, EssForecastAgent>();
builder.Services.AddSingleton<ISpecialistAgent, ReviewAgent>();
builder.Services.AddTransient<AgentLoop>();
builder.Services.AddTransient<OrchestratorAgent>();

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c => c.SwaggerDoc("v1", new() { Title = "Agentic Forecast API (HSS + ESS)", Version = "v1" }));
builder.Services.AddProblemDetails();

var app = builder.Build();

app.UseExceptionHandler();
app.UseSwagger();
app.UseSwaggerUI();

// ================================================================ agentic endpoints

var agent = app.MapGroup("/api/agent").WithTags("Agent (LLM delegation loop)");

agent.MapPost("/run", async (AgentRunRequest request, OrchestratorAgent orchestrator, CancellationToken ct) =>
{
    if (string.IsNullOrWhiteSpace(request.Goal))
        return Results.BadRequest(new { error = "goal is required" });
    try
    {
        return Results.Ok(await orchestrator.RunAsync(request, ct));
    }
    catch (LlmException ex)
    {
        return Results.Problem(ex.Message, statusCode: StatusCodes.Status502BadGateway, title: "LLM provider error");
    }
})
.WithSummary("Give the orchestrator a goal. It delegates to specialist agents in a loop and returns the answer plus a full trace.");

// Same run, streamed as NDJSON: one {"type":"step"} line per trace step, then {"type":"result"} or {"type":"error"}.
agent.MapPost("/run/stream", async (AgentRunRequest request, OrchestratorAgent orchestrator, HttpContext http, CancellationToken ct) =>
{
    if (string.IsNullOrWhiteSpace(request.Goal))
    {
        http.Response.StatusCode = StatusCodes.Status400BadRequest;
        await http.Response.WriteAsJsonAsync(new { error = "goal is required" }, ct);
        return;
    }

    var json = new JsonSerializerOptions(JsonSerializerDefaults.Web);
    var channel = Channel.CreateUnbounded<object>();
    http.Response.ContentType = "application/x-ndjson";
    http.Response.Headers.CacheControl = "no-cache";

    var run = Task.Run(async () =>
    {
        try
        {
            var result = await orchestrator.RunAsync(request, ct, step => channel.Writer.TryWrite(new { type = "step", step }));
            channel.Writer.TryWrite(new { type = "result", result });
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            channel.Writer.TryWrite(new { type = "error", message = ex.Message });
        }
        finally
        {
            channel.Writer.TryComplete();
        }
    }, ct);

    await foreach (var item in channel.Reader.ReadAllAsync(ct))
    {
        await http.Response.WriteAsync(JsonSerializer.Serialize(item, json) + "\n", ct);
        await http.Response.Body.FlushAsync(ct);
    }
    await run;
})
.WithSummary("Same as /run, but streams each step as it happens (NDJSON).");

agent.MapGet("/agents", (OrchestratorAgent orchestrator) =>
    orchestrator.Specialists.Select(s => new
    {
        name = s.Name,
        description = s.Description,
        tools = s.Tools.Select(t => new { t.Name, t.Description })
    }))
.WithSummary("List the specialist agents and their tools.");

// ================================================================ direct (no LLM) endpoints
// Same deterministic tools the agents call. Useful for testing without an API key.

var hss = app.MapGroup("/api/hss").WithTags("HSS - patient risk (no LLM)");
hss.MapGet("/quality", (HssService s) => s.DataQualityReport());
hss.MapGet("/patients", (HssService s) => s.PatientIds);
hss.MapGet("/evaluate", (HssService s) => s.Evaluate());
hss.MapGet("/flags", (HssService s, DateOnly? date) => s.FlagPatients(date));
hss.MapGet("/patients/{patientId}/features", (HssService s, string patientId, DateOnly? date) => s.PatientFeatures(patientId, date));

var ess = app.MapGroup("/api/ess").WithTags("ESS - flower demand (no LLM)");
ess.MapGet("/quality", (EssService s) => s.DataQualityReport());
ess.MapGet("/flowers", (EssService s) => s.Flowers);
ess.MapGet("/flowers/{flower}/history", (EssService s, string flower, DateOnly? to, int? days) => s.History(flower, to, days ?? 90));
ess.MapGet("/evaluate", (EssService s, string? flower) => s.Evaluate(flower));
ess.MapGet("/forecast", (EssService s, DateOnly? date, string? flower, bool? promotion) => s.Forecast(date, flower, promotion ?? false));
ess.MapGet("/flowers/{flower}/features", (EssService s, string flower, DateOnly date) => s.FlowerFeatures(flower, date));

app.MapGet("/", () => Results.Redirect("/swagger")).ExcludeFromDescription();

app.Run();
