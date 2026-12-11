using System.Text;
using Agent.Application.Abstractions;
using Agent.Domain.Entities;
using Agent.Infrastructure.Llm;
using Agent.Shared.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace Agent.Infrastructure.Persistence;

/// <summary>
/// Development seed: demo tenant, one configuration per registered agent module, prompt v1, tool
/// registrations with default role permissions, and synthetic sample knowledge. Idempotent.
/// </summary>
public static class DbSeeder
{
    public static async Task SeedAsync(IServiceProvider root, bool applyMigrations, CancellationToken ct = default)
    {
        using var scope = root.CreateScope();
        var sp = scope.ServiceProvider;
        var logger = sp.GetRequiredService<ILoggerFactory>().CreateLogger("DbSeeder");
        sp.GetRequiredService<ITenantContext>().Set(PlatformConstants.DefaultTenantId);
        var db = sp.GetRequiredService<AgentDbContext>();

        if (applyMigrations && db.Database.IsRelational()) await db.Database.MigrateAsync(ct);
        else await db.Database.EnsureCreatedAsync(ct);

        if (!await db.Tenants.AnyAsync(t => t.Id == PlatformConstants.DefaultTenantId, ct))
        {
            db.Tenants.Add(new Tenant { Id = PlatformConstants.DefaultTenantId, Name = "Demo Tenant" });
            await db.SaveChangesAsync(ct);
        }

        var llm = sp.GetRequiredService<IOptions<LlmOptions>>().Value;
        var agents = sp.GetRequiredService<IAgentRegistry>();
        var tools = sp.GetRequiredService<IToolRegistry>();
        var knowledge = sp.GetRequiredService<IKnowledgeService>();

        foreach (var agent in agents.All)
        {
            var config = await db.AgentConfigurations.Include(a => a.Tools).ThenInclude(t => t.Permissions)
                .FirstOrDefaultAsync(a => a.Key == agent.DefaultKey, ct);
            if (config is null)
            {
                config = new AgentConfiguration
                {
                    TenantId = PlatformConstants.DefaultTenantId,
                    Key = agent.DefaultKey,
                    Name = agent.DefaultName,
                    Description = agent.DefaultDescription,
                    AgentType = agent.AgentType,
                    LlmProvider = llm.DefaultProvider,
                    Model = string.Empty, // empty = provider default model
                    WelcomeMessage = agent.DefaultWelcomeMessage,
                    RequiredFields = [.. agent.DefaultRequiredFields],
                    BusinessHours = "Mon–Fri 08:00–18:00, Sat 09:00–13:00",
                    EscalationKeywords = ["speak to a human", "talk to a human", "real person", "human agent", "receptionist", "customer service representative"],
                    UpdatedBy = "seed",
                };
                db.AgentConfigurations.Add(config);
                db.AgentPromptVersions.Add(new AgentPromptVersion
                {
                    TenantId = config.TenantId, AgentConfigurationId = config.Id, VersionNumber = 1,
                    Content = agent.DefaultSystemPrompt, IsActive = true, Notes = "Initial version (seed)", CreatedBy = "seed",
                });
                logger.LogInformation("Seeded agent configuration {Agent}", agent.DefaultKey);
            }

            foreach (var tool in tools.GetTools(agent.AgentType))
            {
                if (config.Tools.Any(t => t.Name == tool.Name)) continue;
                var row = new AgentTool { TenantId = config.TenantId, AgentConfigurationId = config.Id, Name = tool.Name };
                row.Permissions.AddRange(tool.Policy.DefaultRoles.Select(r => new AgentToolPermission { TenantId = config.TenantId, AgentToolId = row.Id, Role = r }));
                config.Tools.Add(row);
                db.AgentTools.Add(row);
            }
            await db.SaveChangesAsync(ct);

            foreach (var seed in agent.SampleKnowledge)
            {
                if (await db.KnowledgeDocuments.AnyAsync(d => d.AgentKey == config.Key && d.Title == seed.Title, ct)) continue;
                try
                {
                    await knowledge.IngestAsync(config.Key, seed.Title, seed.FileName, "text/markdown",
                        new MemoryStream(Encoding.UTF8.GetBytes(seed.Content)), ct);
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    logger.LogWarning(ex, "Could not seed knowledge document {Title}", seed.Title);
                }
            }
        }
    }
}
