using System.Text.Json;
using RagAgent.Models;

namespace RagAgent.Services;

/// <summary>Loads the synthetic data from the Data folder into memory.</summary>
public sealed class DataStore
{
    public IReadOnlyList<PatientDocument> PatientDocuments { get; }
    public IReadOnlyList<ProjectDocument> ProjectDocuments { get; }
    public IReadOnlyList<AppUser> Users { get; }

    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNameCaseInsensitive = true };

    public DataStore(string dataFolder)
    {
        PatientDocuments = Load<PatientDocument>(Path.Combine(dataFolder, "patients.json"));
        ProjectDocuments = Load<ProjectDocument>(Path.Combine(dataFolder, "projects.json"));
        Users = Load<AppUser>(Path.Combine(dataFolder, "users.json"));
    }

    private static List<T> Load<T>(string path)
    {
        if (!File.Exists(path))
            throw new FileNotFoundException($"Data file not found: {path}");
        return JsonSerializer.Deserialize<List<T>>(File.ReadAllText(path), JsonOptions) ?? new List<T>();
    }

    public AppUser? FindUser(string userId) =>
        Users.FirstOrDefault(u => u.UserId.Equals(userId, StringComparison.OrdinalIgnoreCase));
}
