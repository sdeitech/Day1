using System.Text.Json;
using System.Text.Json.Serialization;
using Backend.Models;

namespace Backend.Services;

public class FieldDef
{
    public string Key { get; set; } = "";
    public string Label { get; set; } = "";
    public string Type { get; set; } = "text";          // text | name | date | time | choice
    public string? Description { get; set; }
    public string? ChoiceFrom { get; set; }              // providers | items
    public bool IsFreeText => Type is "text" or "name";
}

public class Provider
{
    public string Name { get; set; } = "";
    public string Department { get; set; } = "";
}

public class CatalogItem
{
    public string Name { get; set; } = "";
    public string Category { get; set; } = "";
    public decimal Price { get; set; }
}

public class Catalog
{
    public List<string> Times { get; set; } = new();
    public List<string> ClosedDays { get; set; } = new();
    public List<Provider> Providers { get; set; } = new();
    public List<CatalogItem> Items { get; set; } = new();
    public string Currency { get; set; } = "USD";
}

/// <summary>Reads the JSON that describes a domain (required fields + catalog) out of the database row.</summary>
public static class DomainSchema
{
    private static readonly JsonSerializerOptions Opts = new() { PropertyNameCaseInsensitive = true };

    public static List<FieldDef> Fields(BusinessDomain d) =>
        JsonSerializer.Deserialize<List<FieldDef>>(d.RequiredFieldsJson, Opts) ?? new();

    public static Catalog Catalog(BusinessDomain d) =>
        JsonSerializer.Deserialize<Catalog>(string.IsNullOrWhiteSpace(d.CatalogJson) ? "{}" : d.CatalogJson, Opts) ?? new();

    public static List<string> QuickPrompts(BusinessDomain d) =>
        JsonSerializer.Deserialize<List<string>>(d.QuickPromptsJson, Opts) ?? new();

    /// <summary>Does a free-text value (doctor name or department) refer to this provider?</summary>
    public static bool Matches(string? value, Provider p)
    {
        if (string.IsNullOrWhiteSpace(value)) return false;
        var v = value.Trim().ToLowerInvariant();
        var n = p.Name.ToLowerInvariant();
        var dep = p.Department.ToLowerInvariant();
        return v == n || v == dep || n.Contains(v) || dep.Contains(v) || v.Contains(n) || v.Contains(dep);
    }

    /// <summary>Candidate (value, matchText) pairs for a choice field, used by the Mock LLM.</summary>
    public static List<(string Value, string Text)> ChoiceCandidates(FieldDef f, Catalog c)
    {
        var res = new List<(string, string)>();
        if (f.ChoiceFrom == "providers")
        {
            foreach (var p in c.Providers)
            {
                if (!res.Any(r => r.Item1 == p.Department)) res.Add((p.Department, p.Department));
                res.Add((p.Name, p.Name));
            }
        }
        else if (f.ChoiceFrom == "items")
        {
            foreach (var i in c.Items) res.Add((i.Name, $"{i.Name} {i.Category}"));
        }
        return res;
    }
}
