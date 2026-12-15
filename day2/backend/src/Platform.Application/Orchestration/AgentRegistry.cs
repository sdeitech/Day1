using Platform.Application.Abstractions.Agents;
using Platform.Application.Agents;
using Platform.Application.DTOs;

namespace Platform.Application.Orchestration;

public sealed class AgentRegistry : IAgentRegistry
{
    private readonly IntentDetectionAgent _intent;
    private readonly ClinicalExtractionAgent _clinical;
    private readonly LogisticsExtractionAgent _logistics;
    private readonly ValidationAgent _validation;
    private readonly ReviewAgent _review;

    public AgentRegistry(IntentDetectionAgent intent, ClinicalExtractionAgent clinical,
        LogisticsExtractionAgent logistics, ValidationAgent validation, ReviewAgent review)
    {
        _intent = intent;
        _clinical = clinical;
        _logistics = logistics;
        _validation = validation;
        _review = review;
    }

    public IReadOnlyList<AgentDefinition> Definitions => new[]
    {
        new AgentDefinition(_intent.Name, _intent.Description),
        new AgentDefinition(_clinical.Name, _clinical.Description),
        new AgentDefinition(_logistics.Name, _logistics.Description),
        new AgentDefinition(_validation.Name, _validation.Description),
        new AgentDefinition(_review.Name, _review.Description)
    };

    public IAgent IntentDetection => _intent;
    public IAgent Validation => _validation;
    public IAgent Review => _review;

    public IAgent ExtractionFor(Platform.Domain.Common.WorkflowType workflow) =>
        workflow == Platform.Domain.Common.WorkflowType.Clinical ? _clinical : _logistics;

    public IReadOnlyList<AgentDefinitionDto> Describe() => new[]
    {
        new AgentDefinitionDto(_intent.Name, _intent.Description, "orchestration", Array.Empty<string>()),
        new AgentDefinitionDto(_clinical.Name, _clinical.Description, "extraction",
            new[] { "clinical_schema_validation" }),
        new AgentDefinitionDto(_logistics.Name, _logistics.Description, "extraction",
            new[] { "logistics_schema_validation", "pincode_validation", "phone_validation", "date_validation" }),
        new AgentDefinitionDto(_validation.Name, _validation.Description, "validation",
            new[] { "clinical_schema_validation", "logistics_schema_validation", "pincode_validation", "phone_validation", "date_validation" }),
        new AgentDefinitionDto(_review.Name, _review.Description, "review", Array.Empty<string>())
    };
}
