using System.Text.RegularExpressions;
using Platform.Application.Abstractions.Agents;
using Platform.Application.Abstractions.AI;
using Platform.Domain.Common;

namespace Platform.Application.Agents;

/// <summary>Deterministic routing first. Ambiguous input is never executed without clarification.</summary>
public sealed partial class IntentDetectionAgent : IAgent
{
    private static readonly string[] ClinicalKeywords =
    {
        "patient", "clinical", "fever", "cough", "symptom", "diagnosis", "diagnose", "prescription",
        "medication", "metformin", "paracetamol", "blood pressure", "bp", "vitals", "complaint",
        "follow up", "follow-up", "doctor", "mg", "tablet", "systolic", "diastolic", "history of",
        "investigation", "cbc", "blood sugar", "hospital"
    };

    private static readonly string[] LogisticsKeywords =
    {
        "shipment", "transport", "carton", "cartons", "pallet", "cargo", "consignment", "pickup",
        "pick up", "delivery", "pincode", "pin code", "postal", "kg", "weight", "container",
        "vehicle", "truck", "warehouse", "insurance", "hazardous", "commodity", "goods", "freight",
        "logistics", "supplier", "consignee"
    };

    public string Name => "IntentDetectionAgent";
    public string Description => "Routes untrusted text to clinical or logistics using deterministic keyword scoring; ambiguous requests require clarification.";

    public Task<AgentResult> ExecuteAsync(AgentContext context, CancellationToken cancellationToken)
    {
        var explicitWorkflow = ParseWorkflow(context.RequestedWorkflow);
        if (explicitWorkflow.HasValue)
        {
            var intent = explicitWorkflow == WorkflowType.Clinical
                ? "create_clinical_document"
                : "create_logistics_booking";
            var result = new IntentResult(explicitWorkflow, intent, 1.0, false, null, false);
            context.Intent = result;
            context.Workflow = explicitWorkflow;
            return Task.FromResult(AgentResult.Completed(
                $"Explicit workflow '{explicitWorkflow}' selected.", result));
        }

        var text = context.Input.ToLowerInvariant();
        var clinicalScore = Count(text, ClinicalKeywords);
        var logisticsScore = Count(text, LogisticsKeywords);

        if (clinicalScore == 0 && logisticsScore == 0 || clinicalScore == logisticsScore)
        {
            var question = "I could not confidently determine whether this is a clinical note or a logistics booking. Please choose the workflow and try again.";
            var ambiguous = new IntentResult(null, "clarify", 0, true, question, false);
            context.Intent = ambiguous;
            return Task.FromResult(AgentResult.Completed("Workflow is ambiguous; clarification requested.", ambiguous));
        }

        var workflow = clinicalScore > logisticsScore ? WorkflowType.Clinical : WorkflowType.Logistics;
        var confidence = Math.Round((double)Math.Max(clinicalScore, logisticsScore) /
                                    (clinicalScore + logisticsScore), 2);
        var detected = new IntentResult(workflow, workflow == WorkflowType.Clinical
            ? "create_clinical_document"
            : "create_logistics_booking", confidence, false, null, false);
        context.Intent = detected;
        context.Workflow = workflow;

        return Task.FromResult(AgentResult.Completed(
            $"Routed to {workflow} (confidence {confidence:P0}).", detected));
    }

    private static int Count(string text, IEnumerable<string> keywords) =>
        keywords.Sum(keyword => Regex.Matches(text, $@"\b{Regex.Escape(keyword)}\b").Count);

    private static WorkflowType? ParseWorkflow(string? value) => value?.Trim().ToLowerInvariant() switch
    {
        "clinical" => WorkflowType.Clinical,
        "logistics" => WorkflowType.Logistics,
        _ => null
    };
}

public sealed class ClinicalExtractionAgent : IAgent
{
    private readonly IClinicalExtractionService _service;

    public ClinicalExtractionAgent(IClinicalExtractionService service) => _service = service;

    public string Name => "ClinicalExtractionAgent";
    public string Description => "Schema-constrained clinical NLP extraction with field evidence and missing-field detection.";

    public async Task<AgentResult> ExecuteAsync(AgentContext context, CancellationToken cancellationToken)
    {
        var extraction = await _service.ExtractAsync(context.Input, context.InputType, cancellationToken);
        context.Extraction = extraction;
        context.IsMock = extraction.IsMock;
        context.Warnings.AddRange(extraction.Warnings);
        return AgentResult.Completed(
            $"Extracted {extraction.Fields.Count} fields; {extraction.MissingFields.Count} missing; {extraction.Conflicts.Count} conflicts.",
            extraction, extraction.Warnings);
    }
}

public sealed class LogisticsExtractionAgent : IAgent
{
    private readonly ILogisticsExtractionService _service;

    public LogisticsExtractionAgent(ILogisticsExtractionService service) => _service = service;

    public string Name => "LogisticsExtractionAgent";
    public string Description => "Schema-constrained shipment NLP extraction with evidence and conflict detection.";

    public async Task<AgentResult> ExecuteAsync(AgentContext context, CancellationToken cancellationToken)
    {
        var extraction = await _service.ExtractAsync(context.Input, context.InputType, cancellationToken);
        context.Extraction = extraction;
        context.IsMock = extraction.IsMock;
        context.Warnings.AddRange(extraction.Warnings);
        return AgentResult.Completed(
            $"Extracted {extraction.Fields.Count} fields; {extraction.MissingFields.Count} missing; {extraction.Conflicts.Count} conflicts.",
            extraction, extraction.Warnings);
    }
}
