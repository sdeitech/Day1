// ─────────────────────────────────────────────────────────────────────────────
//  Speech / Text  ->  Typed, Validated, Traceable JSON
//  Microsoft Agent Framework  +  Claude API  +  ASP.NET Core Minimal API  +  Swagger
//
//  dotnet run   →   open http://localhost:5080/swagger
// ─────────────────────────────────────────────────────────────────────────────
using System.Text.Json;
using System.Text.Json.Serialization;
using ExtractionDemo;
using Microsoft.AspNetCore.Mvc;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddSingleton<ExtractionService>();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    var xml = Path.Combine(AppContext.BaseDirectory, "ExtractionDemo.xml");
    if (File.Exists(xml)) c.IncludeXmlComments(xml);
    c.SwaggerDoc("v1", new()
    {
    Title = "Clinical & Freight Extraction API",
    Version = "v1",
    Description = "Speech/text → typed, validated, traceable JSON. " +
                  "Extractor agent ⇄ Validator (playbook rules) ⇄ Reviewer agent, built on Microsoft Agent Framework with Claude. " +
                  "Leave 'text' empty to use the built-in sample."
    });
});
builder.Services.ConfigureHttpJsonOptions(o =>
{
    o.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
    o.SerializerOptions.Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping;
    o.SerializerOptions.DefaultIgnoreCondition = JsonIgnoreCondition.Never;
    o.SerializerOptions.Converters.Add(new DateOnlyJsonConverter());   // DateOnly <-> "yyyy-MM-dd"
});

var app = builder.Build();

app.UseSwagger();   // serves /swagger/v1/swagger.json

// Swagger UI page (loaded from CDN – no Swashbuckle.SwaggerUI package needed)
app.MapGet("/swagger", () => Results.Content("""
    <!doctype html>
    <html>
    <head>
      <meta charset="utf-8" />
      <title>Extraction API</title>
      <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css" />
    </head>
    <body>
      <div id="swagger-ui"></div>
      <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
      <script>
        SwaggerUIBundle({ url: '/swagger/v1/swagger.json', dom_id: '#swagger-ui', tryItOutEnabled: true });
      </script>
    </body>
    </html>
    """, "text/html")).ExcludeFromDescription();
app.MapGet("/", () => Results.Redirect("/swagger")).ExcludeFromDescription();

// ───────────────────────────── Extraction ─────────────────────────────
var extract = app.MapGroup("/api/extract").WithTags("1. Extraction");

extract.MapPost("/clinical", (ExtractRequest req, ExtractionService svc, CancellationToken ct) =>
        Run<ClinicalNote>(svc, "clinical", req.Text, req.ReferenceDate, ct))
    .WithSummary("Doctor–patient consultation text → structured clinical note")
    .Produces<ExtractionResponse<ClinicalNote>>(200)
    .Produces<ExtractionResponse<ClinicalNote>>(422)
    .ProducesProblem(500);

extract.MapPost("/quote", (ExtractRequest req, ExtractionService svc, CancellationToken ct) =>
        Run<QuoteRequest>(svc, "quote", req.Text, req.ReferenceDate, ct))
    .WithSummary("Customer email text → structured freight quote request")
    .Produces<ExtractionResponse<QuoteRequest>>(200)
    .Produces<ExtractionResponse<QuoteRequest>>(422)
    .ProducesProblem(500);

extract.MapPost("/clinical/audio", async (IFormFile file, [FromQuery] DateOnly? referenceDate, ExtractionService svc, CancellationToken ct) =>
        await RunAudio<ClinicalNote>(svc, "clinical", file, referenceDate, ct))
    .WithSummary("Consultation audio (.wav/.mp3/.m4a) → Whisper → structured clinical note")
    .Accepts<IFormFile>("multipart/form-data")
    .Produces<ExtractionResponse<ClinicalNote>>(200)
    .Produces<ExtractionResponse<ClinicalNote>>(422)
    .ProducesProblem(500)
    .DisableAntiforgery();

extract.MapPost("/quote/audio", async (IFormFile file, [FromQuery] DateOnly? referenceDate, ExtractionService svc, CancellationToken ct) =>
        await RunAudio<QuoteRequest>(svc, "quote", file, referenceDate, ct))
    .WithSummary("Voice message (.wav/.mp3/.m4a) → Whisper → structured freight quote request")
    .Accepts<IFormFile>("multipart/form-data")
    .Produces<ExtractionResponse<QuoteRequest>>(200)
    .Produces<ExtractionResponse<QuoteRequest>>(422)
    .ProducesProblem(500)
    .DisableAntiforgery();

// ───────────────────────────── Playbook ─────────────────────────────
var pb = app.MapGroup("/api/playbook").WithTags("2. Playbook");

pb.MapGet("/", (ExtractionService svc) => Results.Ok(svc.Playbook))
  .WithSummary("Full playbook: instructions, loop settings and rules");

pb.MapGet("/{mode:regex(^(clinical|quote)$)}", (string mode, ExtractionService svc) => Results.Ok(svc.Playbook.Get(Key(mode))))
  .WithSummary("Playbook for one task");

pb.MapPut("/{mode:regex(^(clinical|quote)$)}/rules", (string mode, List<Rule> rules, ExtractionService svc) =>
  {
      svc.SaveRules(Key(mode), rules);
      return Results.Ok(svc.Playbook.Get(Key(mode)).Rules);
  })
  .WithSummary("Replace the rules for one task (saved to playbook.json)");

pb.MapPost("/reload", (ExtractionService svc) =>
  {
      svc.ReloadPlaybook();
      return Results.Ok(new { reloaded = true, svc.Playbook.Version });
  })
  .WithSummary("Reload playbook.json after editing it by hand");

// ───────────────────────────── Samples ─────────────────────────────
app.MapGet("/api/samples/{mode:regex(^(clinical|quote)$)}", async (string mode, ExtractionService svc) =>
        Results.Text(await File.ReadAllTextAsync(svc.SamplePath(Key(mode)))))
   .WithTags("3. Samples")
   .WithSummary("Built-in sample input (copy, edit and send to /api/extract)")
   .Produces<string>(200, "text/plain");

app.Run();


// ═════════════════════════════════ helpers ═════════════════════════════════

static string Key(string m) => m.ToLowerInvariant();

static async Task<IResult> Run<T>(ExtractionService svc, string mode, string? text, DateOnly? refDate, CancellationToken ct)
    where T : class
{
    try
    {
        var res = await svc.ExtractAsync<T>(mode, text, refDate, ct);
        return res.Status == "accepted" ? Results.Ok(res) : Results.UnprocessableEntity(res);
    }
    catch (OperationCanceledException) when (!ct.IsCancellationRequested)
    {
        // HttpClient timeout (the model took too long) - not the user cancelling
        return Results.Problem(
            title: "Model timed out",
            detail: "The model did not answer in time. On CPU, small local models can be very slow: " +
                    "use a cloud model (e.g. OLLAMA_MODEL = glm-5.3-flash:cloud), set useReviewer=false / maxAttempts=1 " +
                    "in playbook.json, or increase OLLAMA_TIMEOUT_MINUTES.",
            statusCode: 504);
    }
    catch (Exception ex) when (ex is not OperationCanceledException)
    {
        return Results.Problem(title: "Extraction failed", detail: ex.Message, statusCode: 500);
    }
}

static async Task<IResult> RunAudio<T>(ExtractionService svc, string mode, IFormFile file, DateOnly? refDate, CancellationToken ct)
    where T : class
{
    if (file is null || file.Length == 0) return Results.BadRequest("Upload an audio file");
    try
    {
        await using var stream = file.OpenReadStream();
        var text = await svc.TranscribeAsync(stream, file.FileName, ct);
        return await Run<T>(svc, mode, text, refDate, ct);
    }
    catch (Exception ex) when (ex is not OperationCanceledException)
    {
        return Results.Problem(title: "Transcription failed", detail: ex.Message, statusCode: 500);
    }
}

// ───────────────────────────── request types ─────────────────────────────

public sealed class ExtractRequest
{
    /// <summary>Transcript or email text. Leave empty to use the built-in sample.</summary>
    public string? Text { get; set; }

    /// <summary>yyyy-MM-dd. Used to resolve "next week", "early next month" etc. Leave empty for today.</summary>
    /// <example>2026-12-14</example>
    public DateOnly? ReferenceDate { get; set; }
}

public partial class Program { }
