using System.Text.Json.Nodes;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;

var builder = WebApplication.CreateBuilder(args);

var guardOptions = builder.Configuration.GetSection("Guardrails").Get<GuardrailOptions>() ?? new GuardrailOptions();

builder.Services.AddHttpClient("gemini", c =>
{
    c.BaseAddress = new Uri("https://generativelanguage.googleapis.com/");
    c.Timeout = TimeSpan.FromMinutes(2);
});
builder.Services.AddCors(o => o.AddDefaultPolicy(p =>
    p.WithOrigins("http://localhost:4200").AllowAnyHeader().AllowAnyMethod()));

// Guardrail: limit how many messages each client (by IP address) can send per minute.
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("chat", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = guardOptions.RequestsPerMinute,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0,
        }));
    o.OnRejected = async (ctx, ct) =>
        await ctx.HttpContext.Response.WriteAsJsonAsync(new
        {
            detail = $"You're sending messages too quickly (limit {guardOptions.RequestsPerMinute} per minute). Wait a moment and try again.",
        }, ct);
});

var app = builder.Build();
app.UseCors();
app.UseRateLimiter();

// Key: "Gemini:ApiKey" in appsettings.Development.json, or the GEMINI_API_KEY environment variable.
string? GetApiKey()
{
    var key = app.Configuration["Gemini:ApiKey"];
    if (string.IsNullOrWhiteSpace(key) || key.StartsWith("PASTE-"))
        key = app.Configuration["GEMINI_API_KEY"];
    return string.IsNullOrWhiteSpace(key) ? null : key.Trim();
}

// The browser sends the whole conversation each time; the server keeps no state.
app.MapPost("/api/chat", async (ChatRequest req, IHttpClientFactory factory, ILogger<Program> log) =>
{
    var messages = req.Messages ?? [];

    // Guardrail 1: input checks (shape, length, jailbreak attempts, blocked topics).
    var check = Guardrails.CheckInput(messages, guardOptions);
    if (!check.Allowed)
    {
        log.LogWarning("Input blocked: {Reason}", check.Reason);
        return Results.Ok(new ChatResponse(check.Reason!, Blocked: true));
    }

    var apiKey = GetApiKey();
    if (apiKey is null)
        return Results.Problem("No Gemini key found. Put it in Api/appsettings.Development.json under Gemini:ApiKey.", statusCode: 500);
    var model = app.Configuration["Gemini:Model"] ?? "gemini-flash-lite-latest";

    // Guardrail 2: mask personal data in user messages before it leaves this server.
    var masked = new HashSet<string>();
    var contents = new JsonArray();
    var latest = messages[^1];
    foreach (var m in messages.TakeLast(guardOptions.MaxMessages))
    {
        var text = m.Text ?? "";
        if (guardOptions.RedactPersonalInfo && m.Role == "user")
        {
            var (clean, found) = Guardrails.RedactPersonalInfo(text);
            text = clean;
            if (ReferenceEquals(m, latest)) masked.UnionWith(found);
        }
        contents.Add(new JsonObject
        {
            ["role"] = m.Role == "user" ? "user" : "model", // Gemini calls the assistant "model"
            ["parts"] = new JsonArray(new JsonObject { ["text"] = text }),
        });
    }

    // Guardrail 3: system rules plus Gemini's own safety filters.
    var safety = new JsonArray();
    foreach (var category in new[] { "HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH",
                                     "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_DANGEROUS_CONTENT" })
        safety.Add(new JsonObject { ["category"] = category, ["threshold"] = guardOptions.SafetyThreshold });

    var body = new JsonObject
    {
        ["systemInstruction"] = new JsonObject
        {
            ["parts"] = new JsonArray(new JsonObject { ["text"] = Guardrails.SystemRules }),
        },
        ["contents"] = contents,
        ["safetySettings"] = safety,
    };

    using var request = new HttpRequestMessage(HttpMethod.Post, $"v1beta/models/{model}:generateContent")
    {
        Content = JsonContent.Create(body),
    };
    request.Headers.Add("x-goog-api-key", apiKey);

    using var response = await factory.CreateClient("gemini").SendAsync(request);
    var json = await response.Content.ReadAsStringAsync();
    var code = (int)response.StatusCode;

    if (!response.IsSuccessStatusCode)
    {
        var message = JsonNode.Parse(json)?["error"]?["message"]?.GetValue<string>() ?? json;
        return Results.Problem($"Gemini API error ({code}): {message}", statusCode: code is 429 or 503 ? code : 502);
    }

    var root = JsonNode.Parse(json);
    const string safetyRefusal = "Sorry, I can't help with that request.";

    // Gemini blocked the prompt itself.
    if (root?["promptFeedback"]?["blockReason"]?.GetValue<string>() is { } blockReason)
    {
        log.LogWarning("Gemini blocked the prompt: {Reason}", blockReason);
        return Results.Ok(new ChatResponse(safetyRefusal, Blocked: true));
    }

    var candidate = root?["candidates"]?[0];
    var finish = candidate?["finishReason"]?.GetValue<string>();

    // Gemini stopped the reply for safety reasons.
    if (finish is "SAFETY" or "PROHIBITED_CONTENT" or "BLOCKLIST" or "SPII" or "RECITATION")
    {
        log.LogWarning("Gemini blocked the reply: {Reason}", finish);
        return Results.Ok(new ChatResponse(safetyRefusal, Blocked: true));
    }

    var reply = string.Concat(
        (candidate?["content"]?["parts"]?.AsArray() ?? [])
            .Select(p => p?["text"]?.GetValue<string>() ?? ""));
    if (reply.Length == 0)
        reply = $"(No reply — finish reason: {finish ?? "unknown"})";

    // Guardrail 4: mask any personal data that appears in the reply.
    if (guardOptions.RedactPersonalInfo)
        reply = Guardrails.RedactPersonalInfo(reply).Text;

    string? notice = masked.Count > 0
        ? $"For your privacy, your {string.Join(", ", masked)} was removed before sending."
        : null;

    return Results.Ok(new ChatResponse(reply, Blocked: false, Notice: notice));
}).RequireRateLimiting("chat");

app.Run();

public record ChatMessage(string Role, string Text); // Role: "user" or "assistant"
public record ChatRequest(List<ChatMessage>? Messages);
public record ChatResponse(string Reply, bool Blocked = false, string? Notice = null);
