namespace Backend.Rag;

/// <summary>Document sensitivity. A user needs clearance >= the document's level.</summary>
public enum Sensitivity { Public = 0, Standard = 1, Restricted = 2 }

/// <summary>A single structured fact extracted from (and traceable to) one document line.</summary>
public record RagFact(string Key, string Value, string? Unit, string? Flag, DateOnly Date, string Line);

public class RagDoc
{
    public required string Id { get; init; }
    public required string Domain { get; init; }
    public required string Org { get; init; }
    public required string SubjectId { get; init; }
    public required string SubjectName { get; init; }
    public required string Type { get; init; }
    public required string Title { get; init; }
    public required DateOnly Date { get; init; }
    public required Sensitivity Sensitivity { get; init; }
    public required string Text { get; init; }
    public required string File { get; init; }
    public List<RagFact> Facts { get; init; } = new();
}

public class RagUser
{
    public required string Id { get; init; }
    public required string Name { get; init; }
    public required string Domain { get; init; }
    public required string Role { get; init; }
    public required string Description { get; init; }
    public required string[] Orgs { get; init; }
    public required Sensitivity Clearance { get; init; }
    /// <summary>Document types this role may read (empty = none).</summary>
    public required string[] AllowedTypes { get; init; }
}

public record RagUserDto(string Id, string Name, string Role, string Description, string[] Orgs, string Clearance, string[] AllowedTypes);

public record AskRequest(string Domain, string UserId, string Question, bool UseLlm = true);

public record CitationDto(int N, string DocId, string Title, string Type, string Org, string Date, string Snippet);

public record TraceStep(string Step, string Detail);

public record RetrievedDto(string DocId, string Title, double Score);

public record RagTrace(
    string? Subject, string Intent, List<string> Keys, int AuthorizedDocs, int BlockedByPolicy,
    List<RetrievedDto> Retrieved, string Grounding, List<TraceStep> Steps);

/// <summary>Status: answered | not_available | clarify</summary>
public record AskResponse(string Status, string Answer, List<CitationDto> Citations, RagTrace Trace, string Mode);

public record DocViewDto(string Id, string Title, string Type, string Org, string Date, string Sensitivity, string Subject, string Text);

public record DomainInfoDto(string Key, string Name, string Title, string Description, string[] Orgs, int Docs, int Subjects, string[] Examples);
