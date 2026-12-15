using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Backend.Knowledge;

public record IngestRequest(string Title, string DocType, DateTime DocumentDate, string Content, int? PatientId, string? Collection);

/// <summary>
/// Enterprise Knowledge Intelligence Agent API (HSS + ESS). Every endpoint except the demo user list requires the
/// X-User-Id header; the backend loads that user's organization and grants and enforces them on every query.
/// </summary>
[ApiController]
[Route("api/kb")]
public class KnowledgeController(
    KnowledgeDbContext db, KnowledgeAuth auth, KnowledgeSearchService search, DocumentIngestionService ingest) : ControllerBase
{
    private static readonly string[] EssQuestions =
    {
        "What was the cargo of the SS Aurora?",
        "Who was the master of the SS Aurora?",
        "What happened at the Port of Valmere in June 1901?",
        "What does the treaty say about fishing rights?",
        "What tariff was agreed on grain?"
    };

    /// <summary>Demo "login as" list. Replace with the real SmartCare sign-in in production.</summary>
    [HttpGet("users")]
    public async Task<IActionResult> Users()
    {
        var rows = await (from u in db.Users.AsNoTracking()
                          join o in db.Organizations.AsNoTracking() on u.OrganizationId equals o.Id
                          orderby u.Id
                          select new { u.Id, u.Name, u.Role, Organization = o.Name, o.Domain }).ToListAsync();
        return Ok(rows);
    }

    /// <summary>The caller's identity, organization and authorized scope, plus suggested questions.</summary>
    [HttpGet("me")]
    public async Task<IActionResult> Me()
    {
        var ctx = await auth.ResolveAsync(Request);
        if (ctx == null) return Unauthorized(new { error = "Unknown user" });

        object scope; List<string> questions;
        if (ctx.Org.Domain == "HSS")
        {
            var patients = await auth.AuthorizedPatientsAsync(ctx);
            scope = patients.Select(p => new { p.Id, p.Name, p.Mrn, DateOfBirth = p.DateOfBirth.ToString("yyyy-MM-dd") });
            var unique = patients.FirstOrDefault(p => patients.Count(x => x.Name == p.Name) == 1);
            var dup = patients.FirstOrDefault(p => patients.Count(x => x.Name == p.Name) > 1);
            questions = new List<string>();
            if (unique != null)
            {
                questions.Add($"What was {unique.Name}'s blood pressure in the last six months?");
                questions.Add($"Summarize {unique.Name}'s medical history");
                questions.Add($"Show all HbA1c reports for {unique.Name}");
                questions.Add($"What medications has {unique.Name} been prescribed?");
                questions.Add($"What was {unique.Name}'s highest recorded temperature?");
            }
            if (dup != null) questions.Add($"Show {dup.Name}'s BP readings");
            questions.Add("Show patients who have recorded high BP readings");
            questions.Add("What was Robert Chen's blood pressure?");
        }
        else
        {
            scope = ctx.Groups.Where(g => g.StartsWith("collection:")).Select(g => g["collection:".Length..]).OrderBy(x => x).ToList();
            questions = EssQuestions.ToList();
        }
        return Ok(new
        {
            ctx.User.Id, ctx.User.Name, ctx.User.Role,
            Organization = ctx.Org.Name, ctx.Org.Domain, Scope = scope, SuggestedQuestions = questions
        });
    }

    [HttpPost("search")]
    public async Task<IActionResult> Search([FromBody] SearchRequest req, CancellationToken ct)
    {
        var ctx = await auth.ResolveAsync(Request);
        if (ctx == null) return Unauthorized(new { error = "Unknown user" });
        if (string.IsNullOrWhiteSpace(req.Query)) return BadRequest(new { error = "query is required" });
        return Ok(await search.SearchAsync(ctx, req, ct));
    }

    /// <summary>Opens a source document. Permissions are re-validated here, even if the link came from an earlier answer.</summary>
    [HttpGet("documents/{id:int}")]
    public async Task<IActionResult> GetDocument(int id)
    {
        var ctx = await auth.ResolveAsync(Request);
        if (ctx == null) return Unauthorized(new { error = "Unknown user" });

        var doc = await auth.AuthorizedDocuments(ctx).AsNoTracking().FirstOrDefaultAsync(d => d.Id == id);
        if (doc == null) return NotFound(new { error = "Document not found" });   // identical for "missing" and "not allowed"

        var patient = doc.PatientId == null ? null : await db.Patients.AsNoTracking().FirstOrDefaultAsync(p => p.Id == doc.PatientId);
        var quarantined = await db.Chunks.CountAsync(c => c.DocumentId == id && c.IsSuspicious);
        db.AuditLog.Add(new AuditEntry { UserId = ctx.User.Id, Action = "OPEN_DOCUMENT", DocumentIds = id.ToString(), Outcome = "OK" });
        await db.SaveChangesAsync();

        return Ok(new
        {
            doc.Id, doc.Title, doc.DocType, DocumentDate = doc.DocumentDate.ToString("yyyy-MM-dd"), doc.Content,
            PatientName = patient?.Name, PatientMrn = patient?.Mrn, doc.Collection, Organization = ctx.Org.Name,
            QuarantinedSections = quarantined
        });
    }

    /// <summary>Ingestion: chunk, embed and index a new document. The caller must already hold access to the target patient/collection.</summary>
    [HttpPost("documents")]
    public async Task<IActionResult> Ingest([FromBody] IngestRequest req)
    {
        var ctx = await auth.ResolveAsync(Request);
        if (ctx == null) return Unauthorized(new { error = "Unknown user" });
        if (string.IsNullOrWhiteSpace(req.Content) || string.IsNullOrWhiteSpace(req.Title)) return BadRequest(new { error = "title and content are required" });

        string group;
        if (req.PatientId != null)
        {
            var p = await db.Patients.AsNoTracking().FirstOrDefaultAsync(x => x.Id == req.PatientId && x.OrganizationId == ctx.Org.Id);
            if (p == null || !ctx.Groups.Contains(p.AccessGroup)) return NotFound(new { error = "Patient not found" });
            group = p.AccessGroup;
        }
        else if (!string.IsNullOrWhiteSpace(req.Collection))
        {
            group = $"collection:{req.Collection}";
            if (ctx.Org.Domain != "ESS" || !ctx.Groups.Contains(group)) return NotFound(new { error = "Collection not found" });
        }
        else return BadRequest(new { error = "patientId or collection is required" });

        var doc = new KbDocument
        {
            OrganizationId = ctx.Org.Id, AccessGroup = group, PatientId = req.PatientId, Collection = req.Collection,
            Title = req.Title, DocType = string.IsNullOrWhiteSpace(req.DocType) ? "Document" : req.DocType,
            DocumentDate = req.DocumentDate == default ? DateTime.Today : req.DocumentDate,
            Content = req.Content, UploadedBy = ctx.User.Name
        };
        var (chunks, suspicious) = ingest.Add(doc);
        db.AuditLog.Add(new AuditEntry { UserId = ctx.User.Id, Action = "INGEST", Outcome = "OK" });
        await db.SaveChangesAsync();
        return Ok(new { doc.Id, Chunks = chunks, QuarantinedSections = suspicious });
    }

    /// <summary>The caller's own recent audit trail (queries, searches and opened documents).</summary>
    [HttpGet("audit")]
    public async Task<IActionResult> Audit()
    {
        var ctx = await auth.ResolveAsync(Request);
        if (ctx == null) return Unauthorized(new { error = "Unknown user" });
        var rows = await db.AuditLog.AsNoTracking().Where(a => a.UserId == ctx.User.Id)
            .OrderByDescending(a => a.Id).Take(25).ToListAsync();
        return Ok(rows.Select(a => new { a.Id, a.Action, a.Query, a.DocumentIds, a.Outcome, At = a.At.ToString("yyyy-MM-dd HH:mm:ss") }));
    }
}
