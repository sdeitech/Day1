namespace CcdaChatbot.Ccda;

/// <summary>A C-CDA turned into plain text the agent's tools can hand to the model.</summary>
public sealed class CcdaDocument
{
    public required string Title { get; init; }
    public string? DocumentDate { get; init; }
    public string? Author { get; init; }
    public string? Organization { get; init; }
    public required CcdaPatient Patient { get; init; }
    public required IReadOnlyList<CcdaSection> Sections { get; init; }
}

public sealed record CcdaPatient(
    string Name,
    string? BirthDate,
    string? Gender,
    string? Race,
    string? Ethnicity,
    string? Language,
    string? Address,
    string? Phone);

/// <param name="Key">Stable short name the model asks for, such as "medications".</param>
/// <param name="Code">The section's LOINC code.</param>
/// <param name="Text">The section's human-readable narrative, one fact per line.</param>
/// <param name="CodedItems">Codes found in the section's structured entries (RxNorm, SNOMED CT, LOINC...).</param>
public sealed record CcdaSection(
    string Key,
    string Code,
    string Title,
    string Text,
    IReadOnlyList<CodedItem> CodedItems)
{
    public string[] Lines => Text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
}

public sealed record CodedItem(string Display, string Code, string System);
