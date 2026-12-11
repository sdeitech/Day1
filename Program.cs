using System.Diagnostics;
using System.Text;
using AppointmentAgent;

Console.OutputEncoding = Encoding.UTF8;
Console.InputEncoding = Encoding.UTF8;

// Config and data live in the folder you run the app from.
var baseDir = Directory.GetCurrentDirectory();
var config = BookingConfig.LoadOrCreate(Path.Combine(baseDir, "booking-config.json"));

if (args.Contains("--selftest"))
{
    return SelfTest.Run(config);
}

var booking = new BookingService(config, Path.Combine(baseDir, "data"));
booking.InviteWritten += path =>
{
    Console.ForegroundColor = ConsoleColor.DarkGray;
    Console.WriteLine($"  [calendar invite saved: {path}]");
    Console.ResetColor();
    if (config.OpenInviteAfterChange)
    {
        try { Process.Start(new ProcessStartInfo(path) { UseShellExecute = true }); }
        catch (Exception ex) { Console.WriteLine($"  [could not open the invite automatically: {ex.Message}]"); }
    }
};

// Every booking, reschedule and cancellation is confirmed by the client here, in code,
// whichever AI is used.
var tools = new BookingTools(booking, summary =>
{
    Console.ForegroundColor = ConsoleColor.Yellow;
    Console.Write($"\n  Confirm: {summary}? [y/n] ");
    Console.ResetColor();
    var answer = Console.ReadLine()?.Trim().ToLowerInvariant();
    return answer is "y" or "yes" or "haan" or "han" or "ha" or "ji" or "ok";
});

// Pick the AI provider from booking-config.json ("gemini" or "claude").
IBookingAgent agent;
switch (config.Provider.Trim().ToLowerInvariant())
{
    case "gemini":
        var geminiKey = AgentCommon.GetEnv("GEMINI_API_KEY");
        if (geminiKey is null)
        {
            AgentCommon.WriteError("GEMINI_API_KEY is not set. Run: setx GEMINI_API_KEY \"your-key\"  then open a new terminal.");
            return 1;
        }
        agent = new GeminiAgent(config, booking, tools, geminiKey);
        break;

    case "claude":
        agent = new ClaudeAgent(config, booking, tools);
        break;

    default:
        AgentCommon.WriteError($"Unknown Provider \"{config.Provider}\" in booking-config.json. Use \"gemini\" or \"claude\".");
        return 1;
}

Console.WriteLine($"=== {config.BusinessName} - appointment assistant ===");
Console.WriteLine($"AI: {agent.DisplayName}.  Type your message, or 'exit' to quit.");
AgentCommon.WriteAgent($"Hi! I can book, reschedule or cancel an appointment with {config.BusinessName}. How can I help?");

while (true)
{
    Console.ForegroundColor = ConsoleColor.Cyan;
    Console.Write("\nYou: ");
    Console.ResetColor();
    var line = Console.ReadLine();
    if (line is null || line.Trim().Equals("exit", StringComparison.OrdinalIgnoreCase)) break;
    if (string.IsNullOrWhiteSpace(line)) continue;

    try
    {
        await agent.RunTurn(line);
    }
    catch (TurnAbortedException ex)
    {
        AgentCommon.WriteError(ex.Message);
    }
}

return 0;
