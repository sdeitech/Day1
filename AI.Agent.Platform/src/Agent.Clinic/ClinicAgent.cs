using Agent.Application.Abstractions;
using Agent.Clinic.Integration;

namespace Agent.Clinic;

public sealed class ClinicAgent(IClinicApiClient api) : IAgent
{
    public const string Type = "clinic-booking";

    public string AgentType => Type;
    public string DefaultKey => "clinic";
    public string DefaultName => "Clinic Appointment Assistant";
    public string DefaultDescription => "Books, reschedules and cancels clinic appointments with identity verification.";
    public string DefaultWelcomeMessage =>
        "Hello! I'm the clinic's virtual assistant. I can help you book, reschedule or cancel an appointment. What can I do for you today? (I can't give medical advice — in an emergency, call your local emergency number.)";
    public string DefaultSystemPrompt => Resources.Read("clinic-system.md");
    public IReadOnlyList<string> DefaultRequiredFields => ["patientId", "slotId", "appointmentTypeId", "reason"];
    public bool UsesMockIntegrations => api.IsMock;
    public IReadOnlyList<KnowledgeSeed> SampleKnowledge => [new("Clinic policies (sample)", "clinic-policies.md", Resources.Read("clinic-knowledge.md"))];
}

internal static class Resources
{
    public static string Read(string name)
    {
        var assembly = typeof(Resources).Assembly;
        var resource = assembly.GetManifestResourceNames().First(n => n.EndsWith(name, StringComparison.Ordinal));
        using var stream = assembly.GetManifestResourceStream(resource)!;
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
