using Backend.Data;
using Backend.Knowledge;
using Backend.Models;
using Backend.Services;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

builder.Services.AddDbContext<AppDbContext>(o =>
    o.UseSqlite(builder.Configuration.GetConnectionString("Default") ?? "Data Source=booking-agent.db"));

builder.Services.Configure<LlmOptions>(builder.Configuration.GetSection("Llm"));
builder.Services.AddHttpClient("llm", c => c.Timeout = TimeSpan.FromSeconds(90));

builder.Services.AddSingleton<ChatSessionStore>();
builder.Services.AddScoped<BookingTools>();
builder.Services.AddScoped<MockChatEngine>();
builder.Services.AddScoped<AnthropicChatEngine>();

// ---- Enterprise Knowledge Intelligence Agent (HSS + ESS): separate SQLite file, RAG pipeline, access control
builder.Services.AddDbContext<KnowledgeDbContext>(o =>
    o.UseSqlite(builder.Configuration.GetConnectionString("Knowledge") ?? "Data Source=knowledge.db"));
builder.Services.AddSingleton<IEmbeddingService, HashingEmbeddingService>();
builder.Services.AddScoped<KnowledgeAuth>();
builder.Services.AddScoped<HybridRetriever>();
builder.Services.AddScoped<DocumentIngestionService>();
builder.Services.AddScoped<KnowledgeSeeder>();
builder.Services.AddScoped<LlmAnswerGenerator>();
builder.Services.AddScoped<KnowledgeSearchService>();

// ---- Trends and prediction (HSS risk flags, ESS demand forecast): synthetic data, built once in memory
builder.Services.AddSingleton<Backend.Forecasting.HssForecastService>();
builder.Services.AddSingleton<Backend.Forecasting.EssForecastService>();

// ---- FLMS agentic AI (project forecasts, risks, corrective actions, weekly summaries, chat): multi-tenant dummy data
builder.Services.AddSingleton<Backend.Flms.FlmsStore>();
builder.Services.AddScoped<Backend.Flms.FlmsLlm>();

// ---- Document extraction (HSS pharmacy OCR, ESS contracts): provider-neutral wrapper, bounded retry, review queue
builder.Services.AddSingleton<Backend.Extraction.IDocumentAdapter, Backend.Extraction.DigitalAdapter>();
builder.Services.AddSingleton<Backend.Extraction.IDocumentAdapter, Backend.Extraction.ScannedAdapter>();
builder.Services.AddSingleton<Backend.Extraction.IDocumentAdapter, Backend.Extraction.PhotoAdapter>();
builder.Services.AddSingleton<Backend.Extraction.IDocumentAdapter, Backend.Extraction.HandwrittenAdapter>();
builder.Services.AddSingleton<Backend.Extraction.IExtractionProvider>(new Backend.Extraction.MockProvider("mock-alpha", "mock-extract-alpha", "2026-12"));
builder.Services.AddSingleton<Backend.Extraction.IExtractionProvider>(new Backend.Extraction.MockProvider("mock-beta", "mock-extract-beta", "2026-11"));
builder.Services.AddSingleton<Backend.Extraction.IExtractionProvider, Backend.Extraction.AnthropicProvider>();
builder.Services.AddSingleton<Backend.Extraction.ExtractionPipeline>();
builder.Services.AddSingleton<Backend.Extraction.ExtractionStore>();

// ---- Recommendation agents (supplier comparison, pharmacy benefit analytics): evidence, computed figures, checked claims
builder.Services.AddSingleton<Backend.Advisor.AdvisorLlm>();

builder.Services.AddCors(o => o.AddDefaultPolicy(p => p
    .WithOrigins("http://localhost:4200", "http://localhost:64589", "http://127.0.0.1:4200")
    .AllowAnyHeader()
    .AllowAnyMethod()));

var app = builder.Build();

// Create the SQLite database and seed the business domains on startup.
using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    db.Database.EnsureCreated();
    SeedData.Seed(db);

    var kb = scope.ServiceProvider.GetRequiredService<KnowledgeDbContext>();
    kb.Database.EnsureCreated();
    scope.ServiceProvider.GetRequiredService<KnowledgeSeeder>().Seed();
}

app.UseSwagger();
app.UseSwaggerUI();
app.UseCors();
app.MapGet("/", () => Results.Redirect("/swagger"));
app.MapControllers();

app.Run();
