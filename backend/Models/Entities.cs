namespace Backend.Models;

public class BusinessDomain
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    /// <summary>"Clinic", "Florist", "Salon", ...</summary>
    public string Category { get; set; } = "";
    public string SystemInstructions { get; set; } = "";
    /// <summary>JSON array: [{ "key": "...", "label": "...", "description": "..." }]</summary>
    public string RequiredFieldsJson { get; set; } = "[]";
    /// <summary>JSON array of strings shown as quick-prompt chips in the UI.</summary>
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
    /// <summary>Confirmed | Modified | Cancelled</summary>
    public string Status { get; set; } = "Confirmed";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? UpdatedAt { get; set; }
}

public class CatalogItem
{
    public int Id { get; set; }
    public int DomainId { get; set; }
    public string Category { get; set; } = "";
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public decimal Price { get; set; }
    /// <summary>Comma-separated keywords (used by the offline mock LLM to recognise items).</summary>
    public string Keywords { get; set; } = "";
}

public class AppointmentSlot
{
    public int Id { get; set; }
    public int DomainId { get; set; }
    public string Department { get; set; } = "";
    public string Doctor { get; set; } = "";
    public DateTime Start { get; set; }
    public bool IsBooked { get; set; }
}
