using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Platform.Application.Abstractions.AI;
using Platform.Application.Abstractions.Security;
using Platform.Application.Configuration;
using Platform.Domain.AI;
using Platform.Domain.Common;
using Platform.Domain.Identity;

namespace Platform.Infrastructure.Persistence;

/// <summary>
/// Creates the role catalogue and demo accounts. It is idempotent and never overwrites a password
/// that already exists. Demo credentials are configuration values, not hard-coded secrets.
/// </summary>
public sealed class DatabaseSeeder
{
    private readonly ApplicationDbContext _db;
    private readonly IPasswordHasher _hasher;
    private readonly IPromptProvider _prompts;
    private readonly SeedOptions _seed;
    private readonly AIOptions _ai;
    private readonly SpeechOptions _speech;
    private readonly ILogger<DatabaseSeeder> _logger;

    public DatabaseSeeder(ApplicationDbContext db, IPasswordHasher hasher, IPromptProvider prompts,
        IOptions<SeedOptions> seed, IOptions<AIOptions> ai, IOptions<SpeechOptions> speech,
        ILogger<DatabaseSeeder> logger)
    {
        _db = db;
        _hasher = hasher;
        _prompts = prompts;
        _seed = seed.Value;
        _ai = ai.Value;
        _speech = speech.Value;
        _logger = logger;
    }

    public async Task SeedAsync(CancellationToken cancellationToken = default)
    {
        await EnsureRolesAsync(cancellationToken);
        // Roles must be persisted before users are queried/assigned: added-but-unsaved entities are
        // not visible to database queries inside the same unit of work.
        await _db.SaveChangesAsync(cancellationToken);
        await EnsurePromptsAsync(cancellationToken);
        await EnsureProvidersAsync(cancellationToken);

        if (!_seed.Enabled)
        {
            await _db.SaveChangesAsync(cancellationToken);
            return;
        }

        await EnsureUserAsync(_seed.AdminEmail, "Platform Administrator", _seed.AdminPassword,
            new[] { RoleNames.Administrator }, cancellationToken);
        await EnsureUserAsync(_seed.DoctorEmail, "Dr. Demo Clinician", _seed.DoctorPassword,
            new[] { RoleNames.Doctor }, cancellationToken);
        await EnsureUserAsync(_seed.LogisticsEmail, "Demo Logistics Operator", _seed.LogisticsPassword,
            new[] { RoleNames.LogisticsOperator }, cancellationToken);
        await EnsureUserAsync(_seed.ReadOnlyEmail, "Demo Auditor", _seed.ReadOnlyPassword,
            new[] { RoleNames.ReadOnly }, cancellationToken);

        await _db.SaveChangesAsync(cancellationToken);
        _logger.LogInformation("Database seeding completed. Seed accounts enabled: {Enabled}", _seed.Enabled);
    }

    private async Task EnsureRolesAsync(CancellationToken cancellationToken)
    {
        var existing = await _db.Roles.Select(r => r.Name).ToListAsync(cancellationToken);
        var descriptions = new Dictionary<string, string>
        {
            [RoleNames.Administrator] = "Full platform administration, users and configuration.",
            [RoleNames.Doctor] = "Clinical documentation, submission and clinician approval.",
            [RoleNames.LogisticsOperator] = "Logistics bookings and operator confirmation.",
            [RoleNames.ReadOnly] = "Read-only access to records, dashboards and AI status."
        };

        foreach (var role in RoleNames.All)
        {
            if (existing.Contains(role, StringComparer.OrdinalIgnoreCase))
            {
                continue;
            }

            _db.Roles.Add(new Role(role, descriptions[role]));
        }
    }

    private async Task EnsurePromptsAsync(CancellationToken cancellationToken)
    {
        var existing = await _db.PromptVersions
            .Select(p => new { p.Workflow, p.Name, p.Version })
            .ToListAsync(cancellationToken);

        foreach (var prompt in _prompts.GetAll())
        {
            if (existing.Any(p => p.Workflow == prompt.Workflow && p.Name == prompt.Name &&
                                  p.Version == prompt.Version))
            {
                continue;
            }

            _db.PromptVersions.Add(new PromptVersion(prompt.Workflow, prompt.Name, prompt.Version,
                prompt.Checksum, true));
        }
    }

    private async Task EnsureProvidersAsync(CancellationToken cancellationToken)
    {
        var existing = await _db.AIProviderConfigurations.Select(p => p.Capability)
            .ToListAsync(cancellationToken);

        if (!existing.Contains("llm", StringComparer.OrdinalIgnoreCase))
        {
            var isMock = _ai.Provider.Equals("mock", StringComparison.OrdinalIgnoreCase) ||
                         string.IsNullOrWhiteSpace(_ai.ApiKey);
            _db.AIProviderConfigurations.Add(new AIProviderConfiguration("llm",
                isMock ? AIProviderKind.Mock : AIProviderKind.OpenAICompatible,
                isMock ? "deterministic-mock" : _ai.Model, isMock ? null : _ai.BaseUrl, true,
                isMock ? null : "AI__ApiKey"));
        }

        if (!existing.Contains("speech", StringComparer.OrdinalIgnoreCase))
        {
            var isMock = _speech.Provider.Equals("mock", StringComparison.OrdinalIgnoreCase) ||
                         string.IsNullOrWhiteSpace(_speech.ApiKey);
            _db.AIProviderConfigurations.Add(new AIProviderConfiguration("speech",
                isMock ? AIProviderKind.Mock : AIProviderKind.OpenAICompatible,
                isMock ? "mock-speech" : _speech.Model, isMock ? null : _speech.BaseUrl, true,
                isMock ? null : "Speech__ApiKey"));
        }
    }

    private async Task EnsureUserAsync(string email, string displayName, string password, string[] roles,
        CancellationToken cancellationToken)
    {
        var normalized = email.Trim().ToLowerInvariant();
        var user = await _db.Users.Include(u => u.Roles).ThenInclude(r => r.Role)
            .FirstOrDefaultAsync(u => u.Email == normalized, cancellationToken);

        if (user is null)
        {
            user = new User(normalized, displayName, _hasher.Hash(password));
            _db.Users.Add(user);
        }

        foreach (var roleName in roles)
        {
            var role = await _db.Roles.FirstOrDefaultAsync(r => r.Name == roleName, cancellationToken);
            if (role is not null)
            {
                user.AssignRole(role);
            }
        }
    }
}
