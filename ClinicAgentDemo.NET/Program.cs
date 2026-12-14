using ClinicAgentDemo;

var useModel = args.Contains("model");
var useWeb = args.Contains("web");

Func<string, Task<string>> handle;
string title;

if (useModel)
{
    var url = Environment.GetEnvironmentVariable("CLINIC_OLLAMA_URL") ?? "http://127.0.0.1:11434";
    var modelName = Environment.GetEnvironmentVariable("CLINIC_MODEL") ?? "qwen2.5:3b";
    var modelAgent = new ModelAgent(url, modelName);
    var problem = await modelAgent.CheckConnectionAsync();
    if (problem != null)
    {
        Console.WriteLine(problem);
        return;
    }
    var modelGate = new SemaphoreSlim(1, 1);
    handle = async message =>
    {
        await modelGate.WaitAsync();
        try
        {
            return await modelAgent.HandleAsync(message);
        }
        catch (Exception ex)
        {
            return $"Sorry, something went wrong: {ex.Message}";
        }
        finally
        {
            modelGate.Release();
        }
    };
    title = $"Clinic Assistant Agent (.NET + {modelName})";
}
else
{
    var keywordAgent = new ClinicAgent();
    var keywordLock = new object();
    handle = message =>
    {
        lock (keywordLock)
        {
            return Task.FromResult(keywordAgent.Handle(message));
        }
    };
    title = "Clinic Assistant Agent (.NET demo - free, no database)";
}

if (useWeb)
{
    RunWeb(handle);
}
else
{
    await RunConsole(handle, title, useModel);
}

static async Task RunConsole(Func<string, Task<string>> handle, string title, bool useModel)
{
    Console.WriteLine(new string('=', 60));
    Console.WriteLine($" {title}");
    Console.WriteLine(new string('=', 60));
    Console.WriteLine(useModel ? "Type your request in plain words. Type 'quit' to exit." : ClinicAgent.HelpText());
    Console.WriteLine();

    while (true)
    {
        Console.Write("You: ");
        var message = Console.ReadLine();
        if (message == null)
        {
            Console.WriteLine("\nGoodbye!");
            break;
        }

        message = message.Trim();
        if (message.Length == 0) continue;
        if (message.Equals("quit", StringComparison.OrdinalIgnoreCase) || message.Equals("exit", StringComparison.OrdinalIgnoreCase))
        {
            Console.WriteLine("Goodbye!");
            break;
        }

        Console.WriteLine($"Agent: {await handle(message)}\n");
    }
}

static void RunWeb(Func<string, Task<string>> handle)
{
    const string url = "http://127.0.0.1:8000";
    var builder = WebApplication.CreateBuilder();
    builder.WebHost.UseUrls(url);
    builder.Logging.SetMinimumLevel(LogLevel.Warning);
    var app = builder.Build();

    app.MapGet("/", () => Results.Content(WebPage.Html, "text/html; charset=utf-8"));

    app.MapPost("/api/chat", async (ChatRequest request) =>
    {
        var reply = await handle(request.Message ?? "");
        return Results.Json(new { reply });
    });

    Console.WriteLine($"Clinic Assistant UI running at {url}");
    Console.WriteLine("Open that address in your browser. Press Ctrl+C here to stop.");
    app.Run();
}

public record ChatRequest(string? Message);
