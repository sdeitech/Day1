namespace RagAgent.Models;

/// <summary>Common shape for every searchable document (patient record or project archive).</summary>
public abstract class DocumentBase
{
    public string Id { get; set; } = "";
    public string Type { get; set; } = "";
    public DateOnly Date { get; set; }
    public string Author { get; set; } = "";
    public string Title { get; set; } = "";
    public string Content { get; set; } = "";

    /// <summary>The patient ID or project ID this document belongs to. Used for access checks.</summary>
    public abstract string OwnerId { get; }
    public abstract string OwnerName { get; }

    /// <summary>Formats the document for the LLM, with a source tag it must cite.</summary>
    public string ToSourceBlock() =>
        $"[SOURCE: {Id} | {Type} | {Date:yyyy-MM-dd} | {Author}] {Title}\n{Content}";
}

public sealed class PatientDocument : DocumentBase
{
    public string PatientId { get; set; } = "";
    public string PatientName { get; set; } = "";
    public override string OwnerId => PatientId;
    public override string OwnerName => PatientName;
}

public sealed class ProjectDocument : DocumentBase
{
    public string ProjectId { get; set; } = "";
    public string ProjectName { get; set; } = "";
    public override string OwnerId => ProjectId;
    public override string OwnerName => ProjectName;
}

public sealed class AppUser
{
    public string UserId { get; set; } = "";
    public string Name { get; set; } = "";
    public string Role { get; set; } = "";
    public List<string> AllowedPatients { get; set; } = new();
    public List<string> AllowedProjects { get; set; } = new();
}
