using Microsoft.EntityFrameworkCore;

namespace Backend.Knowledge;

/// <summary>Who is asking and what they may read. Built by the backend from the database, never by the LLM.</summary>
public class AccessContext
{
    public AppUser User { get; init; } = null!;
    public Organization Org { get; init; } = null!;
    public HashSet<string> Groups { get; init; } = new();
}

/// <summary>
/// Stand-in for the SmartCare authentication/RBAC layer: the caller identifies itself with the X-User-Id header and the
/// backend loads that user's organization and grants. In production this is replaced by the real token / claims.
/// All retrieval queries are built from this context, so authorization is enforced in the data layer.
/// </summary>
public class KnowledgeAuth(KnowledgeDbContext db)
{
    public const string Header = "X-User-Id";

    public async Task<AccessContext?> ResolveAsync(HttpRequest request)
    {
        if (!request.Headers.TryGetValue(Header, out var raw) || !int.TryParse(raw.ToString(), out var id)) return null;
        return await LoadAsync(id);
    }

    public async Task<AccessContext?> LoadAsync(int userId)
    {
        var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == userId);
        if (user == null) return null;
        var org = await db.Organizations.AsNoTracking().FirstAsync(o => o.Id == user.OrganizationId);
        var groups = await db.UserAccesses.AsNoTracking().Where(a => a.UserId == userId).Select(a => a.AccessGroup).ToListAsync();
        return new AccessContext { User = user, Org = org, Groups = new HashSet<string>(groups) };
    }

    /// <summary>Documents this user may read: same organization AND a matching access group.</summary>
    public IQueryable<KbDocument> AuthorizedDocuments(AccessContext ctx)
    {
        var groups = ctx.Groups.ToList();
        return db.Documents.Where(d => d.OrganizationId == ctx.Org.Id && groups.Contains(d.AccessGroup));
    }

    public async Task<List<Patient>> AuthorizedPatientsAsync(AccessContext ctx)
    {
        var all = await db.Patients.AsNoTracking().Where(p => p.OrganizationId == ctx.Org.Id).ToListAsync();
        return all.Where(p => ctx.Groups.Contains(p.AccessGroup)).OrderBy(p => p.Name).ThenBy(p => p.Mrn).ToList();
    }
}
