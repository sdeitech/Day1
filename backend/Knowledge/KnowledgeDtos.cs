namespace Backend.Knowledge;

public record SearchRequest(string Query, int? PatientId);

public class UnderstandingDto
{
    public string Intent { get; set; } = "";
    public List<string> Parameters { get; set; } = new();
    public string? DateRange { get; set; }
    public string ResponseType { get; set; } = "";
    public string PatientResolution { get; set; } = "NOT_APPLICABLE";   // RESOLVED | AMBIGUOUS | NOT_RESOLVED | NOT_APPLICABLE
}

public class SourceDto
{
    public string Id { get; set; } = "";                 // S1, S2... used for citations in the summary
    public int DocumentId { get; set; }
    public string DocumentType { get; set; } = "";
    public string Title { get; set; } = "";
    public DateTime DocumentDate { get; set; }
    public string? PatientName { get; set; }
    public int Section { get; set; }
    public string RelevantContent { get; set; } = "";
    public string SourceUrl { get; set; } = "";          // authorized endpoint; permissions are re-checked when it is opened
}

public class DataPointDto
{
    public string Parameter { get; set; } = "";
    public string Value { get; set; } = "";
    public DateTime Date { get; set; }
    public string SourceId { get; set; } = "";
    public int DocumentId { get; set; }
    public string DocumentType { get; set; } = "";
    public string? Patient { get; set; }
}

public class ClarificationOption
{
    public int PatientId { get; set; }
    public string Label { get; set; } = "";
}

public class SearchResponse
{
    public string Status { get; set; } = "SUCCESS";      // SUCCESS | PARTIAL | NOT_AVAILABLE | CLARIFICATION_NEEDED
    public string Query { get; set; } = "";
    public string Domain { get; set; } = "";
    public string Organization { get; set; } = "";
    public int? PatientId { get; set; }
    public string? PatientName { get; set; }
    public UnderstandingDto Understanding { get; set; } = new();
    public string Summary { get; set; } = "";
    public List<DataPointDto> Data { get; set; } = new();
    public List<SourceDto> Sources { get; set; } = new();
    public List<string> MissingInformation { get; set; } = new();
    public string Confidence { get; set; } = "NONE";     // HIGH | MEDIUM | LOW | NONE: retrieval quality / evidence coverage, not clinical certainty
    public List<ClarificationOption> ClarificationOptions { get; set; } = new();
    public string Engine { get; set; } = "extractive";
}
