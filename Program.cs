using System.ClientModel;
using System.Collections.Concurrent;
using AppointmentAgent;
using Microsoft.Agents.AI;
using Microsoft.Extensions.AI;
using OpenAI;

// Free cloud model. All three providers below speak the same "OpenAI-style" protocol,
// so only the address, key and model name change. Nothing is downloaded.
//   AI_PROVIDER = github (default) | gemini | groq
//   AI_API_KEY  = your free key for that provider (required)
//   AI_MODEL    = optional, to use another model

// Read a setting from this window first, then from the saved Windows user settings
// (so a key saved with SetEnvironmentVariable(..., "User") works without reopening the window).
static string? Setting(string name) =>
    Environment.GetEnvironmentVariable(name)
    ?? (OperatingSystem.IsWindows() ? Environment.GetEnvironmentVariable(name, EnvironmentVariableTarget.User) : null);

var provider = (Setting("AI_PROVIDER") ?? "github").Trim().ToLowerInvariant();
var (endpoint, defaultModel) = provider switch
{
    "github" => ("https://models.github.ai/inference", "openai/gpt-4.1-mini"),
    "gemini" => ("https://generativelanguage.googleapis.com/v1beta/openai/", "gemini-2.5-flash"),
    "groq"   => ("https://api.groq.com/openai/v1", "openai/gpt-oss-120b"),
    _ => throw new InvalidOperationException($"Unknown AI_PROVIDER '{provider}'. Use github, gemini or groq."),
};
var model = Setting("AI_MODEL") ?? defaultModel;
var apiKey = Setting("AI_API_KEY");
if (string.IsNullOrWhiteSpace(apiKey))
{
    Console.WriteLine("AI_API_KEY is not set. See README.md for how to get a free key.");
    return;
}

// Bookings are saved in this JSON file next to the program.
var store = new AppointmentStore(Path.Combine(AppContext.BaseDirectory, "appointments.json"));

var openAiClient = new OpenAIClient(new ApiKeyCredential(apiKey), new OpenAIClientOptions { Endpoint = new Uri(endpoint) });
IChatClient chatClient = new ChatClientBuilder(openAiClient.GetChatClient(model).AsIChatClient())
    .UseFunctionInvocation()   // lets the model call our C# tools
    .Build();

var tools = new List<AITool>
{
    AIFunctionFactory.Create(store.GetToday),
    AIFunctionFactory.Create(store.ListServices),
    AIFunctionFactory.Create(store.GetFreeSlots),
    AIFunctionFactory.Create(store.BookAppointment),
    AIFunctionFactory.Create(store.FindAppointments),
    AIFunctionFactory.Create(store.CancelAppointment),
};

const string instructions = """
    You are a friendly appointment booking assistant for a clinic.
    Opening hours: Monday to Friday, 9:00 to 17:00, 30-minute slots.

    Rules:
    - Always call GetToday before working out dates like "today", "tomorrow" or "next Monday".
    - Always call GetFreeSlots before offering times. Never invent free times.
    - To book you need: name, phone number, service, date and time. Ask for anything missing, one or two items at a time.
    - Before calling BookAppointment or CancelAppointment, repeat the details and ask the user to confirm (yes/no).
    - After booking, give the user the Booking ID.
    - To cancel or check bookings, ask for the phone number and use FindAppointments.
    - Keep answers short and simple. Do not use tables.
    """;

AIAgent agent = new ChatClientAgent(chatClient, instructions, "AppointmentAgent", "Books clinic appointments", tools);

// One chat history per browser tab. Kept in memory only (lost when the app stops).
var sessions = new ConcurrentDictionary<string, AgentSession>();

// ---------- Web app ----------
var builder = WebApplication.CreateBuilder(args);
builder.Logging.SetMinimumLevel(LogLevel.Warning);
var app = builder.Build();
app.UseDefaultFiles();   // serves wwwroot/index.html at "/"
app.UseStaticFiles();

app.MapGet("/api/info", () => new { provider, model });

app.MapGet("/api/appointments", () => store.GetUpcoming());

app.MapPost("/api/chat", async (ChatRequest req) =>
{
    if (string.IsNullOrWhiteSpace(req.Message)) return Results.BadRequest(new { reply = "Please type a message." });
    var sessionId = string.IsNullOrWhiteSpace(req.SessionId) ? Guid.NewGuid().ToString() : req.SessionId;

    if (!sessions.TryGetValue(sessionId, out var session))
    {
        session = await agent.CreateSessionAsync();
        sessions[sessionId] = session;
    }

    try
    {
        var response = await agent.RunAsync(req.Message, session);
        return Results.Ok(new { sessionId, reply = response.Text });
    }
    catch (ClientResultException ex)
    {
        var hint = ex.Status switch
        {
            401 or 403 => "The API key is wrong or has no access to this model.",
            400 => "Bad request. Often this means a wrong API key or model name.",
            429 => "Free limit reached. Please wait a minute and try again.",
            _ => ex.Message,
        };
        return Results.Ok(new { sessionId, reply = $" Error from {provider} ({ex.Status}). {hint}", error = true });
    }
    catch (HttpRequestException)
    {
        return Results.Ok(new { sessionId, reply = $" Cannot reach {provider}. Check your internet connection.", error = true });
    }
    catch (System.Text.Json.JsonException)
    {
        // Some providers answer a bad key with plain text instead of JSON.
        return Results.Ok(new { sessionId, reply = $" {provider} rejected the request. Check that AI_API_KEY is valid.", error = true });
    }
});

var url = Setting("APP_URL") ?? "http://localhost:5080";
Console.WriteLine($"Appointment Agent ({provider}, model: {model})");
Console.WriteLine($"Open {url} in your browser. Press Ctrl+C to stop.");
app.Run(url);

record ChatRequest(string? SessionId, string Message);
