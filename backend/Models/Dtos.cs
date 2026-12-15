using System.Text.Json.Nodes;

namespace Backend.Models;

public class LlmOptions
{
    /// <summary>true = rule-based Mock LLM (no API key needed). false = call the real LLM.</summary>
    public bool UseMock { get; set; } = true;
    public string ApiKey { get; set; } = "";
    public string Model { get; set; } = "claude-sonnet-5-5";
    public string ApiUrl { get; set; } = "https://api.anthropic.com/v1/messages";
    public int MaxTokens { get; set; } = 1024;

    /// <summary>The key can come from appsettings or from the LLM_API_KEY environment variable.</summary>
    public string EffectiveKey
    {
        get
        {
            var k = Environment.GetEnvironmentVariable("LLM_API_KEY");
            if (string.IsNullOrWhiteSpace(k)) k = ApiKey;
            return string.IsNullOrWhiteSpace(k) || k.StartsWith("PASTE_", StringComparison.OrdinalIgnoreCase) ? "" : k.Trim();
        }
    }
    public bool UseLive => !UseMock && EffectiveKey.Length > 0;
}

public record ChatRequest(string SessionId, int DomainId, string Message);

public record ToolCallInfo(string Name, JsonNode? Arguments, JsonNode? Result);

public class ChatResponse
{
    public string SessionId { get; set; } = "";
    public string Reply { get; set; } = "";
    public BookingDto? Booking { get; set; }
    public List<ToolCallInfo> ToolCalls { get; set; } = new();
    public Dictionary<string, string> CollectedFields { get; set; } = new();
    public string Engine { get; set; } = "mock";
}

public class BookingDto
{
    public int Id { get; set; }
    public string Reference { get; set; } = "";
    public int DomainId { get; set; }
    public string DomainName { get; set; } = "";
    public string Category { get; set; } = "";
    public string CustomerName { get; set; } = "";
    public DateTime ScheduledDateTime { get; set; }
    public JsonNode? Details { get; set; }
    public string Status { get; set; } = "";
    public DateTime CreatedAt { get; set; }
    public DateTime? UpdatedAt { get; set; }

    public static BookingDto From(Booking b, string domainName, string category) => new()
    {
        Id = b.Id,
        Reference = b.Reference,
        DomainId = b.DomainId,
        DomainName = domainName,
        Category = category,
        CustomerName = b.CustomerName,
        ScheduledDateTime = b.ScheduledDateTime,
        Details = JsonNode.Parse(string.IsNullOrWhiteSpace(b.DetailsJson) ? "{}" : b.DetailsJson),
        Status = b.Status,
        CreatedAt = b.CreatedAt,
        UpdatedAt = b.UpdatedAt
    };
}
