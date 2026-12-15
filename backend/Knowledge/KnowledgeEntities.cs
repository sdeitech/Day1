using Microsoft.EntityFrameworkCore;

namespace Backend.Knowledge;

/// <summary>A tenant. Domain is "HSS" (healthcare chart review) or "ESS" (archives).</summary>
public class Organization
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string Domain { get; set; } = "HSS";
}

public class AppUser
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string Role { get; set; } = "";
    public int OrganizationId { get; set; }
}

/// <summary>One grant: the user may read documents whose AccessGroup matches (e.g. "patient:3", "collection:Maritime").</summary>
public class UserAccess
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public string AccessGroup { get; set; } = "";
}

public class Patient
{
    public int Id { get; set; }
    public int OrganizationId { get; set; }
    public string Name { get; set; } = "";
    public string Mrn { get; set; } = "";
    public DateTime DateOfBirth { get; set; }
    public string AccessGroup => $"patient:{Id}";
}

public class KbDocument
{
    public int Id { get; set; }
    public int OrganizationId { get; set; }
    /// <summary>Document-level access label. Authorization = same organization AND user holds this group.</summary>
    public string AccessGroup { get; set; } = "";
    public int? PatientId { get; set; }
    public string? Collection { get; set; }
    public string Title { get; set; } = "";
    public string DocType { get; set; } = "";
    public DateTime DocumentDate { get; set; }
    public string Content { get; set; } = "";
    public string UploadedBy { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.Now;
}

public class KbChunk
{
    public int Id { get; set; }
    public int DocumentId { get; set; }
    public KbDocument? Document { get; set; }
    public int Index { get; set; }
    public string Text { get; set; } = "";
    public byte[] Embedding { get; set; } = Array.Empty<byte>();
    /// <summary>Looks like a prompt-injection attempt: never retrieved, never shown to the LLM.</summary>
    public bool IsSuspicious { get; set; }
}

public class AuditEntry
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public string Action { get; set; } = "";       // SEARCH | OPEN_DOCUMENT | INGEST
    public string Query { get; set; } = "";
    public string DocumentIds { get; set; } = "";
    public string Outcome { get; set; } = "";
    public DateTime At { get; set; } = DateTime.Now;
}

/// <summary>Separate SQLite file so the booking agent's database is untouched.</summary>
public class KnowledgeDbContext(DbContextOptions<KnowledgeDbContext> options) : DbContext(options)
{
    public DbSet<Organization> Organizations => Set<Organization>();
    public DbSet<AppUser> Users => Set<AppUser>();
    public DbSet<UserAccess> UserAccesses => Set<UserAccess>();
    public DbSet<Patient> Patients => Set<Patient>();
    public DbSet<KbDocument> Documents => Set<KbDocument>();
    public DbSet<KbChunk> Chunks => Set<KbChunk>();
    public DbSet<AuditEntry> AuditLog => Set<AuditEntry>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Patient>().Ignore(p => p.AccessGroup);
        b.Entity<KbDocument>().HasIndex(d => new { d.OrganizationId, d.AccessGroup });
        b.Entity<KbChunk>().HasOne(c => c.Document).WithMany().HasForeignKey(c => c.DocumentId).OnDelete(DeleteBehavior.Cascade);
    }
}
