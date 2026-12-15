namespace Backend.Rag;

/// <summary>
/// The single place where "who may read what" is decided. It runs BEFORE retrieval and ranking, so an
/// unauthorised document is never scored, quoted, summarised or shown to the LLM.
/// Rule: same domain AND organisation granted AND clearance >= sensitivity AND document type allowed for the role.
/// </summary>
public class AccessPolicy
{
    public bool Allows(RagUser u, RagDoc d) => Reason(u, d) is null;

    /// <summary>null = allowed, otherwise why the document is blocked.</summary>
    public string? Reason(RagUser u, RagDoc d)
    {
        if (!u.Domain.Equals(d.Domain, StringComparison.OrdinalIgnoreCase)) return "domain";
        if (!u.Orgs.Contains(d.Org)) return "organisation";
        if (u.Clearance < d.Sensitivity) return "sensitivity";
        if (!u.AllowedTypes.Contains(d.Type)) return "document type";
        return null;
    }
}
