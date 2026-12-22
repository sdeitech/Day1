using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Backend.Services;

/// <summary>
/// Fast mode: the deterministic extractor runs first. The LLM is only called for what it could not find, and is asked for
/// the values alone (evidence and inferred flags come from code), which roughly halves what a slow local model has to write.
/// </summary>
public static class FastExtraction
{
    public static string Schema(string schema)
    {
        var node = JsonNode.Parse(schema)!;
        var props = node["properties"]!.AsObject();
        props.Remove("evidence");
        props.Remove("inferred_fields");
        return node.ToJsonString();
    }

    public static string Prompt(string prompt)
    {
        prompt = Regex.Replace(prompt, @",""evidence"":\{[^{}]*\},""inferred_fields"":\[[^\]]*\]", "");
        return Regex.Replace(prompt, @"^\s*- (evidence|inferred_fields):.*$\r?\n?", "", RegexOptions.Multiline);
    }

    /// <summary>Keeps every value the rules found and fills only the empty ones from the LLM.</summary>
    public static T Merge<T>(T rules, T llm)
    {
        var a = JsonSerializer.SerializeToNode(rules)!.AsObject();
        var b = JsonSerializer.SerializeToNode(llm)!.AsObject();
        Fill(a, b);
        return a.Deserialize<T>()!;
    }

    static void Fill(JsonObject into, JsonObject from)
    {
        foreach (var (key, value) in from.ToList())
        {
            var current = into[key];
            if (current is JsonObject co && value is JsonObject vo) Fill(co, vo);
            else if (value is not null && IsEmpty(current)) into[key] = value.DeepClone();
        }
    }

    static bool IsEmpty(JsonNode? n) =>
        n is null || (n is JsonArray a && a.Count == 0) || (n is JsonValue v && v.TryGetValue<string>(out var s) && string.IsNullOrWhiteSpace(s));
}
