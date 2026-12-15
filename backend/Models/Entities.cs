namespace Backend.Models;

/// <summary>A configured business (clinic, florist, salon...). All domain behaviour lives in these rows.</summary>
public class BusinessDomain
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string Category { get; set; } = "";

    /// <summary>Persona / business rules injected into the LLM system prompt.</summary>
    public string SystemInstructions { get; set; } = "";

    /// <summary>JSON array of field definitions: [{key,label,type,description,choiceFrom}]. type = text|name|date|time|choice.</summary>
    public string RequiredFieldsJson { get; set; } = "[]";

    /// <summary>JSON catalog: {times:[], providers:[{name,department}], items:[{name,category,price}], closedDays:[]}.</summary>
    public string CatalogJson { get; set; } = "{}";

    /// <summary>JSON array of suggested first messages shown as chips in the UI.</summary>
    public string QuickPromptsJson { get; set; } = "[]";
}

public class Booking
{
    public int Id { get; set; }
    public string Reference { get; set; } = "";
    public int DomainId { get; set; }
    public BusinessDomain? Domain { get; set; }
    public string CustomerName { get; set; } = "";
    public DateTime ScheduledDateTime { get; set; }
    public string DetailsJson { get; set; } = "{}";
    public string Status { get; set; } = "Confirmed"; // Confirmed | Cancelled
    public DateTime CreatedAt { get; set; } = DateTime.Now;
    public DateTime? UpdatedAt { get; set; }
}
