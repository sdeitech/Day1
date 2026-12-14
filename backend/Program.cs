if (args.Contains("--test")) { await Bot.SelfTest(); return; }

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.SetIsOriginAllowed(o => new Uri(o).Host == "localhost").AllowAnyHeader().AllowAnyMethod()));
var app = builder.Build();
app.UseCors();

app.MapPost("/api/chat", async (ChatRequest req, ILogger<Program> log, CancellationToken ct) =>
{
    if (string.IsNullOrWhiteSpace(req.Message) || req.Message.Length > 500)
        return Results.BadRequest("Message must be 1-500 characters.");
    try { return Results.Ok(await Bot.Answer(req, ct)); }
    catch (Exception e)
    {
        log.LogError(e, "Local Claude call failed");
        return Results.Problem("Local Claude could not answer. Check the backend console.");
    }
});
app.MapGet("/api/movies", () => Bot.Movies);

app.Run("http://localhost:5000");
