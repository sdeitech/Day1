using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Platform.AI.Mock;

internal sealed class MockEnvelope
{
    private readonly JsonObject _data = new();
    private readonly JsonObject _confidence = new();
    private readonly JsonObject _evidence = new();
    private readonly JsonObject _status = new();
    private readonly JsonArray _warnings = new();
    private readonly JsonArray _conflicts = new();

    public void SetData(string key, JsonNode? value) => _data[key] = value;

    public void Set(string key, JsonNode? value, double confidence, string? evidence,
        string status = "explicit")
    {
        _data[key] = value;
        if (value is null || string.IsNullOrWhiteSpace(evidence))
        {
            return;
        }

        _confidence[key] = Math.Clamp(confidence, 0, 1);
        _evidence[key] = evidence.Trim();
        _status[key] = status;
    }

    public void SetPath(string key, JsonNode? value, double confidence, string? evidence,
        string status = "explicit")
    {
        if (value is null || string.IsNullOrWhiteSpace(evidence))
        {
            return;
        }

        _confidence[key] = Math.Clamp(confidence, 0, 1);
        _evidence[key] = evidence.Trim();
        _status[key] = status;
    }

    public void Warn(string message)
    {
        if (!string.IsNullOrWhiteSpace(message))
        {
            _warnings.Add(message.Trim());
        }
    }

    public void Conflict(string field, string message) =>
        _conflicts.Add(new JsonObject { ["field"] = field, ["message"] = message });

    public string Build() => new JsonObject
    {
        ["data"] = _data,
        ["field_confidence"] = _confidence,
        ["evidence"] = _evidence,
        ["field_status"] = _status,
        ["warnings"] = _warnings,
        ["conflicts"] = _conflicts
    }.ToJsonString();

    public static string? MatchText(string text, string pattern, int group = 1)
    {
        var match = Regex.Match(text, pattern, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        return match.Success && match.Groups[group].Success ? match.Groups[group].Value.Trim() : null;
    }

    public static string? MatchSentenceWith(string text, string keywordPattern)
    {
        foreach (var sentence in Regex.Split(text, @"(?<=[.;\n])"))
        {
            if (Regex.IsMatch(sentence, keywordPattern, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
            {
                return sentence.Trim();
            }
        }

        return null;
    }

    public static string Clean(string? value) =>
        string.IsNullOrWhiteSpace(value) ? string.Empty : value.Trim().Trim(',', ';', '.');
}
