using Backend.Data;
using Backend.Services;
using Backend.Services.Llm;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

builder.Services.AddDbContext<AppDbContext>(o =>
    o.UseSqlite(builder.Configuration.GetConnectionString("Default") ?? "Data Source=bookings.db"));

builder.Services.Configure<LlmOptions>(builder.Configuration.GetSection("Llm"));
// LLM_API_KEY environment variable overrides Llm:ApiKey from appsettings.json     
builder.Services.PostConfigure<LlmOptions>(o =>
{
    var env = Environment.GetEnvironmentVariable("LLM_API_KEY");
    if (!string.IsNullOrWhiteSpace(env)) o.ApiKey = env;
});

builder.Services.AddSingleton<SessionStore>();
builder.Services.AddScoped<ToolExecutor>();
builder.Services.AddScoped<MockLlmProvider>();
builder.Services.AddHttpClient<AnthropicProvider>(c => c.Timeout = TimeSpan.FromSeconds(300));
builder.Services.AddHttpClient<OpenAiProvider>(c => c.Timeout = TimeSpan.FromSeconds(300));
builder.Services.AddScoped<ChatService>();
builder.Services.AddHttpClient<AnthropicExtractor>(c => c.Timeout = TimeSpan.FromSeconds(300));
builder.Services.AddHttpClient<OpenAiExtractor>(c => c.Timeout = TimeSpan.FromSeconds(300));
builder.Services.AddScoped<ConsultationService>();
builder.Services.AddScoped<ShipmentService>();

// knowledge agent (RAG): synthetic corpus is built once at startup
builder.Services.AddSingleton<Backend.Rag.RagCorpus>();
builder.Services.AddSingleton<Backend.Rag.AccessPolicy>();
builder.Services.AddHttpClient<TextCompleter>(c => c.Timeout = TimeSpan.FromSeconds(300));
builder.Services.AddScoped<Backend.Rag.RagAgent>();

// Day 4: trends and prediction (synthetic files are generated once, models cached)
builder.Services.AddSingleton<Backend.Forecast.ForecastService>();

// Day 5: FLMS forecasting agent (one SQLite database per tenant)
builder.Services.AddSingleton<Backend.Flms.TenantDbFactory>();
builder.Services.AddSingleton<Backend.Flms.FlmsService>();

builder.Services.AddCors(o => o.AddDefaultPolicy(p => p
    .SetIsOriginAllowed(origin => new Uri(origin).IsLoopback)
    .AllowAnyHeader().AllowAnyMethod()));

var app = builder.Build();

// Create + seed the SQLite database on startup
using (var scope = app.Services.CreateScope())
    SeedData.Initialize(scope.ServiceProvider.GetRequiredService<AppDbContext>());

app.Services.GetRequiredService<Backend.Flms.FlmsService>().Initialize();   // create + seed the tenant databases, first nightly run

app.UseSwagger();
app.UseSwaggerUI();
app.UseCors();
app.MapGet("/", () => Results.Redirect("/swagger")).ExcludeFromDescription();
app.MapControllers();

app.Run();
