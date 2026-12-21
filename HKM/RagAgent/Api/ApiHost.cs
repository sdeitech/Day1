using System.Collections.Concurrent;
using Microsoft.AspNetCore.Mvc;
using RagAgent.Agent;
using RagAgent.Services;

namespace RagAgent.Api;

public sealed record AskRequest(string Question, string? SessionId);
public sealed record AskResponse(string SessionId, string User, string Answer, IReadOnlyList<AgentStep> Steps);

/// <summary>
/// HTTP API around the same agent. Start with:  dotnet run -- --api
///
/// Who is calling comes from the X-User-Id header. That is for the DEMO ONLY:
/// in a real system the user comes from the sign-in token (Entra ID), never from a header the caller sets.
/// </summary>
public static class ApiHost
{
    /// <param name="factory">Null when no LLM is configured: Swagger still opens, /api/ask returns 503.</param>
    public static async Task RunAsync(string[] args, DataStore store, AgentFactory? factory)
    {
        var builder = WebApplication.CreateBuilder(args);

        // Swagger: browse and test the API at /swagger
        builder.Services.AddEndpointsApiExplorer();
        builder.Services.AddSwaggerGen(o => o.SwaggerDoc("v1", new()
        {
            Title = "RAG Agent API",
            Version = "v1",
            Description = "Ask questions over patient records and the project archive. " +
                          "Set the X-User-Id header to a demo user (dr.mehta, dr.rao, nurse.kaur, emp.arjun, emp.sara, mgr.priya)."
        }));

        var app = builder.Build();
        if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable("ASPNETCORE_URLS")))
            app.Urls.Add("http://localhost:5080");

        app.UseSwagger();
        app.UseSwaggerUI();

        // One conversation per user + session, so follow-up questions keep their context.
        var sessions = new ConcurrentDictionary<string, DelegationLoopAgent>();

        // Open the browser at the root and land on Swagger.
        app.MapGet("/", () => Results.Redirect("/swagger")).ExcludeFromDescription();

        app.MapGet("/health", () => Results.Ok(new { status = "ok" }))
           .WithTags("System");

        // Demo helper: which users exist and what they can access.
        app.MapGet("/api/users", () => store.Users.Select(u => new
        {
            u.UserId, u.Name, u.Role, u.AllowedPatients, u.AllowedProjects
        }))
           .WithTags("Demo");

        // Ask the agent a question. [FromHeader] makes Swagger show an X-User-Id box.
        app.MapPost("/api/ask", async (
            [FromHeader(Name = "X-User-Id")] string? userId,
            AskRequest body,
            CancellationToken ct) =>
        {
            if (factory is null)
                return Results.Json(new { error = "No LLM is configured. Fill in the Llm section of appsettings.json and restart." },
                                    statusCode: 503);

            var user = store.FindUser(userId ?? "");
            if (user is null)
                return Results.Json(new { error = "Unknown or missing X-User-Id header." }, statusCode: 401);
            if (string.IsNullOrWhiteSpace(body.Question))
                return Results.BadRequest(new { error = "Question is required." });

            var sessionId = string.IsNullOrWhiteSpace(body.SessionId) ? Guid.NewGuid().ToString("N") : body.SessionId;
            var agent = sessions.GetOrAdd($"{user.UserId}:{sessionId}", _ => factory.Create(new UserContext(user)));

            var result = await agent.AskAsync(body.Question, printSteps: true, ct: ct);
            return Results.Ok(new AskResponse(sessionId, user.UserId, result.Answer, result.Steps));
        })
           .WithTags("Agent")
           .Produces<AskResponse>()
           .Produces(StatusCodes.Status400BadRequest)
           .Produces(StatusCodes.Status401Unauthorized);

        // Clear a conversation.
        app.MapDelete("/api/sessions/{sessionId}", (
            [FromHeader(Name = "X-User-Id")] string? userId,
            string sessionId) =>
            sessions.TryRemove($"{userId}:{sessionId}", out _) ? Results.NoContent() : Results.NotFound())
           .WithTags("Agent");

        Console.WriteLine("RAG Agent API running. Open http://localhost:5080/swagger to try it.");
        await app.RunAsync();
    }
}
