using System.Diagnostics;
using System.Text.Json;

public record Movie(string Title, string[] Aliases, int Year, string Language, string[] Genres,
    string Director, string[] Cast, string[] Songs, double Rating, string Plot);

public record Turn(string From, string Text);
public record ChatRequest(string Message, Turn[]? History);
public record ChatReply(string Text, List<Movie> Movies);

// Answers come from the locally installed Claude Code CLI (`claude -p`), using your Claude login.
// The movie list is the only knowledge Claude is told to use.
public static class Bot
{
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    public static readonly List<Movie> Movies = JsonSerializer.Deserialize<List<Movie>>(
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "movies.json")), Json)!;

    static readonly string SystemPromptFile = WriteSystemPrompt();
    const string Schema = """{"type":"object","properties":{"text":{"type":"string"},"titles":{"type":"array","items":{"type":"string"}}},"required":["text","titles"]}""";

    static string WriteSystemPrompt()
    {
        var path = Path.Combine(Path.GetTempPath(), "moviebot-system-prompt.txt");
        File.WriteAllText(path, $"""
            You are Movie Buddy, a friendly movie recommendation chatbot.
            Answer ONLY using the movie database below. Never mention movies that are not in it.
            - Recommend movies based on the user's taste: genre, language, mood, actor, director, year.
              Ask a short follow-up question if their taste is unclear.
            - Answer questions about these movies: actors/cast, director, songs, release year, genre, rating, plot, language.
            - If something isn't in the database, say you don't have that information.
            - If the question is not about movies, politely steer back to movies.
            - Keep "text" short and conversational (plain text, no markdown). Put list items on separate lines.
            - Put the exact titles of movies you recommend or talk about in "titles" (max 5), or [] if none.

            MOVIE DATABASE (JSON):
            {JsonSerializer.Serialize(Movies, Json)}
            """);
        return path;
    }

    static string ClaudeExe()
    {
        var npm = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "npm", "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
        return File.Exists(npm) ? npm : "claude";
    }

    // ponytail: one CLI process per message (a few seconds each); fine for local testing, use the Anthropic API for real traffic.
    public static async Task<ChatReply> Answer(ChatRequest req, CancellationToken ct)
    {
        var history = (req.History ?? []).TakeLast(10)
            .Select(t => $"{(t.From == "user" ? "User" : "Movie Buddy")}: {t.Text[..Math.Min(t.Text.Length, 2000)]}");
        var prompt = $"Conversation so far:\n{string.Join("\n", history)}\n\nUser: {req.Message}";

        var psi = new ProcessStartInfo(ClaudeExe())
        {
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            WorkingDirectory = Path.GetTempPath(), // keep project CLAUDE.md files out of the bot's context
        };
        foreach (var a in new[] { "-p", "--model", "haiku", "--system-prompt-file", SystemPromptFile,
                     "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence",
                     "--output-format", "json", "--json-schema", Schema })
            psi.ArgumentList.Add(a);

        using var proc = Process.Start(psi)!;
        await proc.StandardInput.WriteAsync(prompt);
        proc.StandardInput.Close();

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(90));
        string stdout, stderr;
        try
        {
            var err = proc.StandardError.ReadToEndAsync(timeout.Token);
            stdout = await proc.StandardOutput.ReadToEndAsync(timeout.Token);
            stderr = await err;
            await proc.WaitForExitAsync(timeout.Token);
        }
        catch (OperationCanceledException)
        {
            proc.Kill(true);
            throw new Exception("Claude took too long to answer.");
        }

        var result = JsonDocument.Parse(stdout.Length > 0 ? stdout : "{}").RootElement;
        if (proc.ExitCode != 0 || !result.TryGetProperty("structured_output", out var output))
            throw new Exception($"Claude CLI failed (exit {proc.ExitCode}): {stderr} {stdout}".Trim());

        var titles = output.GetProperty("titles").EnumerateArray().Select(t => t.GetString()).ToHashSet(StringComparer.OrdinalIgnoreCase);
        return new(output.GetProperty("text").GetString()!.Replace("\\n", "\n"),Movies.Where(m => titles.Contains(m.Title)).ToList());
    }

    // Live check against local Claude: `dotnet run -- --test`
    public static async Task SelfTest()
    {
        async Task<ChatReply> Ask(string q, params Turn[] history) => await Answer(new(q, history), default);

        var r = await Ask("Who directed Inception?");
        Check(r.Text.Contains("Nolan"), r.Text);

        r = await Ask("when did it come out?", new("user", "Tell me about Inception"), new("bot", "Inception is a 2010 sci-fi film."));
        Check(r.Text.Contains("2010"), r.Text);

        r = await Ask("recommend a horror movie");
        Check(r.Movies.Count > 0 && r.Movies.All(m => m.Genres.Contains("Horror")), r.Text + " | " + string.Join(", ", r.Movies.Select(m => m.Title)));

        Console.WriteLine("All bot checks passed.");

        static void Check(bool ok, string got) { if (!ok) throw new Exception("Check failed, got: " + got); }
    }
}
