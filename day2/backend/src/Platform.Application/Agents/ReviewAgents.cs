using System.Text.Json;
using Platform.Application.Abstractions.Agents;
using Platform.Application.DTOs;
using Platform.Domain.Common;

namespace Platform.Application.Agents;

public sealed class ValidationAgent : IAgent
{
    private readonly IToolRegistry _tools;

    public ValidationAgent(IToolRegistry tools) => _tools = tools;

    public string Name => "ValidationAgent";
    public string Description => "Runs registered deterministic validation tools against extracted data. The LLM is never the only validator.";

    public async Task<AgentResult> ExecuteAsync(AgentContext context, CancellationToken cancellationToken)
    {
        var warnings = new List<string>();

        switch (context.Extraction)
        {
            case ExtractionResponse<ClinicalExtractionData> clinical:
            {
                var json = JsonSerializer.Serialize(clinical.Data);
                var result = await _tools.ExecuteAsync(context.ExecutionId, "clinical_schema_validation",
                    new Dictionary<string, string?> { ["data"] = json }, cancellationToken);
                if (!result.Success)
                {
                    warnings.Add($"Clinical schema tool: {result.Summary}");
                }

                break;
            }
            case ExtractionResponse<LogisticsExtractionData> logistics:
            {
                var json = JsonSerializer.Serialize(logistics.Data);
                var schema = await _tools.ExecuteAsync(context.ExecutionId, "logistics_schema_validation",
                    new Dictionary<string, string?> { ["data"] = json }, cancellationToken);
                if (!schema.Success)
                {
                    warnings.Add($"Logistics schema tool: {schema.Summary}");
                }

                if (!string.IsNullOrWhiteSpace(logistics.Data.OriginPincode))
                {
                    var pin = await _tools.ExecuteAsync(context.ExecutionId, "pincode_validation",
                        new Dictionary<string, string?> { ["pincode"] = logistics.Data.OriginPincode },
                        cancellationToken);
                    if (!pin.Success) warnings.Add($"Origin PIN: {pin.Summary}");
                }

                if (!string.IsNullOrWhiteSpace(logistics.Data.DestinationPincode))
                {
                    var pin = await _tools.ExecuteAsync(context.ExecutionId, "pincode_validation",
                        new Dictionary<string, string?> { ["pincode"] = logistics.Data.DestinationPincode },
                        cancellationToken);
                    if (!pin.Success) warnings.Add($"Destination PIN: {pin.Summary}");
                }

                if (!string.IsNullOrWhiteSpace(logistics.Data.ContactPhone))
                {
                    var phone = await _tools.ExecuteAsync(context.ExecutionId, "phone_validation",
                        new Dictionary<string, string?> { ["phone"] = logistics.Data.ContactPhone },
                        cancellationToken);
                    if (!phone.Success) warnings.Add($"Contact phone: {phone.Summary}");
                }

                if (logistics.Data.PickupDate.HasValue)
                {
                    var date = await _tools.ExecuteAsync(context.ExecutionId, "date_validation",
                        new Dictionary<string, string?>
                        {
                            ["date"] = logistics.Data.PickupDate.Value.ToString("yyyy-MM-dd")
                        }, cancellationToken);
                    if (!date.Success) warnings.Add($"Pickup date: {date.Summary}");
                }

                break;
            }
            default:
                return AgentResult.Failed("No extraction output was available for validation.");
        }

        context.Warnings.AddRange(warnings);
        var detail = warnings.Count == 0
            ? "All registered validation tools passed."
            : $"Validation tools reported {warnings.Count} issue(s).";
        return AgentResult.Completed(detail, null, warnings);
    }
}

public sealed class ReviewAgent : IAgent
{
    private static readonly Dictionary<string, string> Labels = new(StringComparer.OrdinalIgnoreCase)
    {
        ["patient_name"] = "patient name",
        ["patient_id"] = "patient ID",
        ["age"] = "age",
        ["sex"] = "sex",
        ["chief_complaint"] = "chief complaint",
        ["duration"] = "complaint duration",
        ["customer_name"] = "customer name",
        ["company"] = "company",
        ["contact_phone"] = "contact phone",
        ["origin_city"] = "origin city",
        ["origin_pincode"] = "origin PIN code",
        ["destination_city"] = "destination city",
        ["destination_pincode"] = "destination PIN code",
        ["commodity"] = "commodity",
        ["package_type"] = "package type",
        ["package_count"] = "package count",
        ["weight_kg"] = "weight",
        ["hazardous"] = "hazardous status",
        ["pickup_date"] = "pickup date",
        ["vehicle_type"] = "vehicle type",
        ["insurance_required"] = "insurance requirement"
    };

    public string Name => "ReviewAndResponseAgent";
    public string Description => "Summarises missing/conflicting information and prepares clarification questions. It never approves records.";

    public Task<AgentResult> ExecuteAsync(AgentContext context, CancellationToken cancellationToken)
    {
        var questions = BuildQuestions(context.Extraction);
        context.ClarificationQuestions.AddRange(questions);

        var (missing, conflicts) = Counts(context.Extraction);
        var summary = missing == 0 && conflicts == 0
            ? "Extraction complete. All mandatory fields are present. Review the evidence and approve manually."
            : $"Extraction complete. {missing} mandatory field(s) and {conflicts} conflict(s) need human attention. Approval is required.";

        context.Summary = summary;
        return Task.FromResult(AgentResult.Completed($"Human-review package prepared with {questions.Count} question(s).",
            null));
    }

    public static IReadOnlyList<string> BuildQuestions(object? extraction)
    {
        var questions = new List<string>();
        switch (extraction)
        {
            case ExtractionResponse<ClinicalExtractionData> clinical:
                questions.AddRange(clinical.MissingFields.Select(path => $"Please provide {Label(path)}."));
                questions.AddRange(clinical.Conflicts.Select(c => c.Message));
                break;
            case ExtractionResponse<LogisticsExtractionData> logistics:
                questions.AddRange(logistics.MissingFields.Select(path => $"Please provide {Label(path)}."));
                questions.AddRange(logistics.Conflicts.Select(c => c.Message));
                break;
        }

        return questions.Distinct().ToList();
    }

    private static (int Missing, int Conflicts) Counts(object? extraction) => extraction switch
    {
        ExtractionResponse<ClinicalExtractionData> c => (c.MissingFields.Count, c.Conflicts.Count),
        ExtractionResponse<LogisticsExtractionData> l => (l.MissingFields.Count, l.Conflicts.Count),
        _ => (0, 0)
    };

    private static string Label(string path)
    {
        if (Labels.TryGetValue(path, out var label))
        {
            return label;
        }

        if (path.StartsWith("medications[", StringComparison.OrdinalIgnoreCase))
        {
            var field = path.Contains(".dose") ? "dose" : path.Contains(".frequency") ? "frequency" : "action";
            return $"medication {field}";
        }

        return path.Replace('_', ' ');
    }
}
