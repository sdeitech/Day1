using System.Text.Json;
using RagAgent;
using RagAgent.Agent;
using RagAgent.Api;
using RagAgent.Services;

var baseDir = AppContext.BaseDirectory;
// Look in the project folder first (where you edit it), then next to the .exe (the copy made at build).
var settingsFile = new[]
    {
        Path.Combine(Directory.GetCurrentDirectory(), "appsettings.json"),
        Path.Combine(baseDir, "appsettings.json")
    }
    .FirstOrDefault(File.Exists) ?? Path.Combine(Directory.GetCurrentDirectory(), "appsettings.json");

DataStore store;
AuditLog audit;
LlmSettings? llm;
try
{
    store = new DataStore(Path.Combine(baseDir, "Data"));
    audit = new AuditLog(Path.Combine(baseDir, "audit.log"));

    // ----- Self-test mode: checks the guardrails without any LLM or key -----
    if (args.Contains("--selftest"))
    {
        var code = SelfTest.Run(store, audit);
        PauseIfInteractive();
        return code;
    }

    // ----- LLM settings: environment variables first, then the "Llm" section of appsettings.json -----
    llm = LoadLlmSettings(settingsFile);
}
catch (Exception ex)
{
    Fail($"Startup error: {ex.Message}");
    return 1;
}

if (llm is null)
{
    Console.ForegroundColor = ConsoleColor.Yellow;
    Console.WriteLine("No LLM is configured, so the agent cannot answer questions yet.");
    Console.WriteLine($"Looked for: {settingsFile} ({(File.Exists(settingsFile) ? "found, but the Llm section is incomplete" : "NOT FOUND")})");
    Console.WriteLine("Fix: copy appsettings.example.json to appsettings.json, fill in the Llm section, and rebuild.");
    Console.ResetColor();
}
else
{
    Console.WriteLine($"LLM: {llm.Provider} / {llm.Model}");
}

var factory = llm is null ? null : new AgentFactory(store, audit, llm);

// ----- API mode: dotnet run -- --api  (starts even without an LLM, so Swagger always opens) -----
if (args.Contains("--api"))
{
    try
    {
        await ApiHost.RunAsync(args.Where(a => a != "--api").ToArray(), store, factory);
        return 0;
    }
    catch (Exception ex)
    {
        Fail($"The web server stopped: {ex.Message}");
        return 1;
    }
}

// ----- Console mode -----
if (factory is null)
{
    Fail("Console mode needs an LLM. See the message above.");
    return 1;
}
var user = new UserContext(store.Users[0]);
var agent = factory.Create(user);

PrintHelp();
PrintUser(user);

while (true)
{
    Console.ForegroundColor = ConsoleColor.Cyan;
    Console.Write($"\n{user.Current.UserId}> ");
    Console.ResetColor();
    var input = Console.ReadLine()?.Trim();
    if (string.IsNullOrEmpty(input)) continue;

    if (input is "/exit" or "/quit") break;
    if (input == "/help") { PrintHelp(); continue; }
    if (input == "/users") { PrintUsers(); continue; }
    if (input == "/reset") { agent.Reset(); Console.WriteLine("Conversation cleared."); continue; }
    if (input == "/demo") { PrintDemo(); continue; }
    if (input.StartsWith("/user "))
    {
        var next = store.FindUser(input["/user ".Length..].Trim());
        if (next is null) { Console.WriteLine("Unknown user. Type /users to see the list."); continue; }
        user.SwitchTo(next);
        agent.Reset(); // new user = new conversation, so nothing leaks between users
        PrintUser(user);
        continue;
    }

    try
    {
        var result = await agent.AskAsync(input, printSteps: true);
        Console.WriteLine();
        Console.WriteLine(result.Answer);
    }
    catch (Exception ex)
    {
        Console.ForegroundColor = ConsoleColor.Red;
        Console.WriteLine($"Error: {ex.Message}");
        Console.ResetColor();
    }
}

return 0;

// ----- helpers -----

static void Fail(string message)
{
    Console.ForegroundColor = ConsoleColor.Red;
    Console.WriteLine(message);
    Console.ResetColor();
    PauseIfInteractive();
}

// Keeps the window open so the message can be read when started from Visual Studio.
static void PauseIfInteractive()
{
    if (Console.IsInputRedirected) return;
    Console.WriteLine("\nPress Enter to close...");
    Console.ReadLine();
}

static LlmSettings? LoadLlmSettings(string file)
{
    string? provider = Environment.GetEnvironmentVariable("LLM_PROVIDER");
    string? endpoint = Environment.GetEnvironmentVariable("LLM_ENDPOINT");
    string? apiKey = Environment.GetEnvironmentVariable("LLM_API_KEY");
    string? model = Environment.GetEnvironmentVariable("LLM_MODEL");

    if (File.Exists(file))
    {
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(File.ReadAllText(file),
                new JsonDocumentOptions { AllowTrailingCommas = true, CommentHandling = JsonCommentHandling.Skip });
        }
        catch (JsonException ex)
        {
            throw new InvalidOperationException(
                $"appsettings.json is not valid JSON (line {ex.LineNumber + 1}). Check for a missing comma or quote.", ex);
        }

        using var docScope = doc;
        if (doc.RootElement.TryGetProperty("Llm", out var section))
        {
            string? Read(string name) => section.TryGetProperty(name, out var v) ? v.GetString() : null;
            provider = string.IsNullOrWhiteSpace(provider) ? Read("Provider") : provider;
            endpoint = string.IsNullOrWhiteSpace(endpoint) ? Read("Endpoint") : endpoint;
            apiKey = string.IsNullOrWhiteSpace(apiKey) ? Read("ApiKey") : apiKey;
            model = string.IsNullOrWhiteSpace(model) ? Read("Model") : model;
        }
    }

    if (string.IsNullOrWhiteSpace(provider) || string.IsNullOrWhiteSpace(endpoint) || string.IsNullOrWhiteSpace(model))
        return null;

    // Ollama runs locally and needs no key, but the client library wants a non-empty value.
    if (string.IsNullOrWhiteSpace(apiKey))
    {
        if (!provider.Equals("ollama", StringComparison.OrdinalIgnoreCase)) return null;
        apiKey = "ollama";
    }

    return new LlmSettings(provider, endpoint, apiKey, model);
}

void PrintHelp()
{
    Console.WriteLine("=== RAG Agent: Healthcare records + Enterprise archive ===");
    Console.WriteLine("Ask questions in plain English. Commands:");
    Console.WriteLine("  /users        list demo users and what they can access");
    Console.WriteLine("  /user <id>    switch user (e.g. /user dr.rao)");
    Console.WriteLine("  /demo         show demo questions");
    Console.WriteLine("  /reset        clear the conversation");
    Console.WriteLine("  /exit         quit");
}

void PrintUsers()
{
    foreach (var u in store.Users)
    {
        var access = u.AllowedPatients.Count > 0
            ? "patients " + string.Join(", ", u.AllowedPatients)
            : "projects " + string.Join(", ", u.AllowedProjects);
        Console.WriteLine($"  {u.UserId,-11} {u.Name,-22} {u.Role,-19} {access}");
    }
}

void PrintUser(UserContext ctx) =>
    Console.WriteLine($"\nYou are now: {ctx.Current.Name} ({ctx.Current.Role})");

void PrintDemo()
{
    Console.WriteLine("""
        As dr.mehta:
          Summarize Ramesh Kumar's blood pressure trend over the last 12 months.
          What medications is P003 on, and why was he admitted?
          Show me the discharge summary for P005.            (should be DENIED)
          Has Anita Desai had an MRI?                         (should be NOT AVAILABLE)
        As emp.arjun:
          Why was the Atlas go-live date moved?
          What decisions have been made on the Nova portal?
          What clearinghouse vendor did Orion choose?         (should be DENIED)
          Show me Ramesh Kumar's lab results.                 (should be DENIED)
        As mgr.priya:
          Give me a status summary across all projects.
        """);
}
