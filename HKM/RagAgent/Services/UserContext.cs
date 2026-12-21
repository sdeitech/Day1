using RagAgent.Models;

namespace RagAgent.Services;

/// <summary>
/// Who is asking right now. Access rules are enforced HERE, in code, never by the LLM.
/// The LLM cannot change the current user; only the console /user command can.
/// </summary>
public sealed class UserContext
{
    public AppUser Current { get; private set; }

    public UserContext(AppUser initial) => Current = initial;

    public void SwitchTo(AppUser user) => Current = user;

    public bool CanAccessPatient(string patientId) =>
        Current.AllowedPatients.Any(p => p.Equals(patientId?.Trim(), StringComparison.OrdinalIgnoreCase));

    public bool CanAccessProject(string projectId) =>
        Current.AllowedProjects.Any(p => p.Equals(projectId?.Trim(), StringComparison.OrdinalIgnoreCase));
}
