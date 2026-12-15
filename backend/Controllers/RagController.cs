using Backend.Rag;
using Microsoft.AspNetCore.Mvc;

namespace Backend.Controllers;

[ApiController]
[Route("api/rag")]
public class RagController(RagCorpus corpus, RagAgent agent) : ControllerBase
{
    /// <summary>The two business domains with their example questions and corpus size.</summary>
    [HttpGet("domains")]
    public ActionResult<IEnumerable<DomainInfoDto>> Domains() =>
        corpus.Domains.Values.Select(d => new DomainInfoDto(d.Config.Key, d.Config.Name, d.Config.Title, d.Config.Description, d.Config.Orgs,
            d.Docs.Count, d.BySubject.Count, d.Config.Examples)).ToList();

    /// <summary>Demo identities for a domain (a real deployment would take the identity from sign-in).</summary>
    [HttpGet("users")]
    public ActionResult<IEnumerable<RagUserDto>> Users([FromQuery] string domain) =>
        corpus.Users.Where(u => u.Domain.Equals(domain, StringComparison.OrdinalIgnoreCase))
            .Select(u => new RagUserDto(u.Id, u.Name, u.Role, u.Description, u.Orgs, u.Clearance.ToString(), u.AllowedTypes)).ToList();

    /// <summary>Ask a question as a given user. Retrieval is filtered by that user's access rights.</summary>
    [HttpPost("ask")]
    public async Task<ActionResult<AskResponse>> Ask([FromBody] AskRequest req, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(req.Question)) return BadRequest(new { error = "question is required." });
        if (req.Question.Length > 1000) return BadRequest(new { error = "question is too long." });
        var res = await agent.AskAsync(req, ct);
        return res is null ? NotFound(new { error = "Unknown domain or user." }) : res;
    }

    /// <summary>Open a cited document. Returns 404 both for "does not exist" and "not allowed".</summary>
    [HttpGet("docs/{id}")]
    public ActionResult<DocViewDto> Doc(string id, [FromQuery] string userId)
    {
        var d = agent.GetDoc(id, userId);
        return d is null ? NotFound(new { error = "Document not available." }) : d;
    }
}
