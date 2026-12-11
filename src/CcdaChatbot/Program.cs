using CcdaChatbot.Agent;
using CcdaChatbot.Ccda;
using Microsoft.AspNetCore.Http.Features;

const long MaxUploadBytes = 5 * 1024 * 1024;
const int MaxQuestionLength = 2000;

var builder = WebApplication.CreateBuilder(args);

var (chatClient, aiInfo) = ChatClientFactory.Create(builder.Configuration);
builder.Services.AddSingleton(chatClient);
builder.Services.AddSingleton(aiInfo);
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<ChatSessionStore>();
builder.Services.AddSingleton<CcdaAgent>();
builder.Services.Configure<FormOptions>(o => o.MultipartBodyLengthLimit = MaxUploadBytes);

var app = builder.Build();
app.UseDefaultFiles();
app.UseStaticFiles();

app.MapGet("/api/config", (AiProviderInfo ai) => new { ai.Provider, ai.Model });

// Upload a C-CDA: parse it and start a new chat about it.
app.MapPost("/api/sessions", async (IFormFile? file, ChatSessionStore store) =>
{
    if (file is null || file.Length == 0)
        return Results.BadRequest(new { error = "Choose a C-CDA XML file to upload." });
    if (file.Length > MaxUploadBytes)
        return Results.BadRequest(new { error = "That file is over 5 MB, which is too big for a C-CDA." });

    CcdaDocument document;
    try
    {
        await using var stream = file.OpenReadStream();
        document = CcdaParser.Parse(stream);
    }
    catch (CcdaParseException ex)
    {
        return Results.BadRequest(new { error = ex.Message });
    }

    var session = store.Create(document);
    return Results.Ok(new
    {
        sessionId = session.Id,
        patient = document.Patient,
        document = new { document.Title, document.DocumentDate, document.Organization },
        sections = document.Sections.Select(s => new { s.Key, s.Title, lines = s.Lines.Length }),
    });
}).DisableAntiforgery();

// Ask a question about the uploaded C-CDA. The agent decides which parts of it to read.
app.MapPost("/api/sessions/{id}/messages", async (
    string id, AskRequest body, ChatSessionStore store, CcdaAgent agent, AiProviderInfo ai,
    ILogger<Program> log, CancellationToken ct) =>
{
    var session = store.Get(id);
    if (session is null)
        return Results.NotFound(new { error = "This chat has expired. Upload the C-CDA again to start a new one." });

    var question = body.Message?.Trim();
    if (string.IsNullOrEmpty(question))
        return Results.BadRequest(new { error = "Type a question first." });
    if (question.Length > MaxQuestionLength)
        return Results.BadRequest(new { error = $"Keep questions under {MaxQuestionLength} characters." });

    try
    {
        return Results.Ok(await agent.AskAsync(session, question, ct));
    }
    catch (OperationCanceledException) when (ct.IsCancellationRequested)
    {
        return Results.StatusCode(499);
    }
    catch (Exception ex)
    {
        // The exception is logged without the question or the document: both are patient data.
        log.LogError("AI call to {Provider} failed: {Type}: {Message}", ai.Provider, ex.GetType().Name, ex.Message);
        return Results.Json(new { error = $"The AI call failed: {ex.Message}", hint = SetupHint(ai, app.Environment.ContentRootPath, ex.Message) }, statusCode: 502);
    }
});

app.MapDelete("/api/sessions/{id}", (string id, ChatSessionStore store) =>
    store.Remove(id) ? Results.NoContent() : Results.NotFound());

app.Run();

static string SetupHint(AiProviderInfo ai, string projectDir, string error) => ai.Provider switch
{
    "Ollama" => $"Is Ollama running at {ai.Endpoint}? Install it from ollama.com, then run: ollama pull {ai.Model}",
    "Gemini" => GeminiHint(ai, projectDir, error),
    _ => "Check Claude credentials: run `ant auth login`, or set the ANTHROPIC_API_KEY environment variable, then restart the app.",
};

// Pick the hint from what Google actually said, so a model or quota problem
// isn't reported as a missing key.
static string GeminiHint(AiProviderInfo ai, string projectDir, string error)
{
    bool Has(params string[] words) => words.Any(w => error.Contains(w, StringComparison.OrdinalIgnoreCase));

    if (Has("no longer available", "is not found", "not supported for generateContent", "NOT_FOUND"))
        return $"Google doesn't offer the model \"{ai.Model}\" to this key. Put the model name Google suggests in AI:Gemini:Model in src/CcdaChatbot/appsettings.json, then restart the app.";
    if (Has("429", "RESOURCE_EXHAUSTED", "quota", "rate limit"))
        return "The Gemini free-tier limit was hit. Wait a minute and ask again; the daily limit resets at midnight Pacific time.";
    // The full project path means the command works from any folder.
    return $"Save your Gemini key by running this in PowerShell, then restart the app:  dotnet user-secrets set \"AI:Gemini:ApiKey\" \"your-key\" --project \"{projectDir}\"";
}

public sealed record AskRequest(string? Message);

public partial class Program;
