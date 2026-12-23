namespace Backend.Extraction;

public record FieldDef(string Name, string Label, string Type, bool Required);
public record SchemaDef(string Domain, string Title, string Version, string Destination, List<FieldDef> Fields);

/// <summary>What every adapter produces, so the wrapper and the providers never care where a document came from.</summary>
public record NormalizedDocument(string Channel, string Adapter, string AdapterVersion, string Text, double OcrConfidence, List<string> Notes, List<string> CorrectedTokens);

public class ExtractedField
{
    public string Name { get; set; } = "";
    public string Label { get; set; } = "";
    public bool Required { get; set; }
    public string? Value { get; set; }
    public string Status { get; set; } = "Missing";   // Extracted | Inferred | Ambiguous | Invalid | Missing | Verified (by reviewer)
    public double Confidence { get; set; }
    public string? Evidence { get; set; }
    public string? Note { get; set; }
}

public record Attempt(int Number, string Outcome, string Reason, long DurationMs, DateTime At);

/// <summary>Recorded with every response: which provider/model/version produced it, with which configuration, and when.</summary>
public record RunRecord(string Provider, string Model, string ModelVersion, string PromptVersion, string SchemaVersion, string Adapter, string AdapterVersion, int ConfigVersion, int MaxAttempts, DateTime At);

public record Issue(string Field, string Severity, string Message);

public class Run
{
    public int Id { get; set; }
    public string Domain { get; set; } = "";
    public string DocName { get; set; } = "";
    public string Channel { get; set; } = "";
    public string OriginalText { get; set; } = "";
    public string NormalizedText { get; set; } = "";
    public List<string> AdapterNotes { get; set; } = new();
    public string Outcome { get; set; } = "";         // Accepted | NeedsReview | Failed
    public string Reason { get; set; } = "";
    public List<ExtractedField> Fields { get; set; } = new();
    public List<Issue> Issues { get; set; } = new();
    public List<Attempt> Attempts { get; set; } = new();
    public RunRecord Record { get; set; } = null!;
    // review queue
    public string? ReviewStatus { get; set; }         // Open | Approved | Rejected  (null = never queued)
    public string? ReviewedBy { get; set; }
    public DateTime? ReviewedAt { get; set; }
    public string? ReviewNote { get; set; }
}

/// <summary>The only thing downstream applications ever see: records that passed the transaction gate.</summary>
public record DownstreamRecord(int Id, int RunId, string Domain, string Destination, Dictionary<string, string> Fields, string ApprovedBy, DateTime At);

public class ExtractionConfig
{
    public int Version { get; set; } = 1;
    public string Provider { get; set; } = "mock-alpha";
    public int MaxAttempts { get; set; } = 3;
    public int TimeoutMs { get; set; } = 20000;
    public double MinConfidence { get; set; } = 0.75;
}

public record ConfigChange(int Version, DateTime At, string By, string Change);
