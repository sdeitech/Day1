using System.Text.Json.Serialization;

namespace Backend.Models;

public class Vitals
{
    [JsonPropertyName("bp_systolic")] public int? BpSystolic { get; set; }
    [JsonPropertyName("bp_diastolic")] public int? BpDiastolic { get; set; }
}

public class Medication
{
    [JsonPropertyName("name")] public string? Name { get; set; }
    [JsonPropertyName("dose")] public string? Dose { get; set; }
    [JsonPropertyName("frequency")] public string? Frequency { get; set; }
    /// <summary>start | continue | stop</summary>
    [JsonPropertyName("action")] public string? Action { get; set; }
}

public class ConsultationData
{
    [JsonPropertyName("patient_name")] public string? PatientName { get; set; }
    [JsonPropertyName("patient_id")] public string? PatientId { get; set; }
    [JsonPropertyName("age")] public int? Age { get; set; }
    [JsonPropertyName("sex")] public string? Sex { get; set; }
    [JsonPropertyName("chief_complaint")] public string? ChiefComplaint { get; set; }
    [JsonPropertyName("duration")] public string? Duration { get; set; }
    [JsonPropertyName("vitals")] public Vitals Vitals { get; set; } = new();
    [JsonPropertyName("history")] public List<string> History { get; set; } = new();
    [JsonPropertyName("medications")] public List<Medication> Medications { get; set; } = new();
    [JsonPropertyName("investigations")] public List<string> Investigations { get; set; } = new();
    [JsonPropertyName("diagnosis")] public string? Diagnosis { get; set; }
    [JsonPropertyName("follow_up_date")] public string? FollowUpDate { get; set; }
}

public record ExtractRequest(string Transcript);

public record ExtractResponse(ConsultationData Data, List<string> MissingRequired, string Mode, string? Warning, List<string> Inferred, Dictionary<string, List<string>> Evidence);
