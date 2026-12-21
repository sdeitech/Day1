using System.Text.RegularExpressions;
using RagAgent.Models;

namespace RagAgent.Services;

/// <summary>
/// Simple keyword retriever (TF-IDF style). Good enough for a demo and needs no extra Azure resources.
/// To go to production, swap this class for Azure AI Search (vector + keyword) with a security filter
/// on OwnerId. The tools and the agent loop do not need to change.
/// </summary>
public static class KeywordSearch
{
    private static readonly HashSet<string> StopWords = new(StringComparer.OrdinalIgnoreCase)
    {
        "the", "a", "an", "and", "or", "of", "for", "to", "in", "on", "at", "is", "are", "was", "were",
        "what", "which", "who", "how", "show", "me", "give", "tell", "about", "with", "from", "by", "any",
        "all", "this", "that", "his", "her", "their", "patient", "project", "please", "summary", "summarize",
        "last", "months", "month", "year", "over", "time", "details", "information", "info"
    };

    public static List<string> Tokenize(string text)
    {
        var tokens = new List<string>();
        foreach (Match m in Regex.Matches(text.ToLowerInvariant(), "[a-z0-9]+"))
        {
            var t = m.Value;
            if (t.Length < 2 || StopWords.Contains(t)) continue;
            // Very light stemming so "medications" matches "medication".
            if (t.Length > 4 && t.EndsWith("s") && !t.EndsWith("ss")) t = t[..^1];
            tokens.Add(t);
        }
        return tokens;
    }

    public static List<(T Doc, double Score)> Search<T>(IEnumerable<T> docs, string query, int top = 5)
        where T : DocumentBase
    {
        var queryTokens = Tokenize(query).Distinct().ToList();
        var docList = docs.ToList();
        if (queryTokens.Count == 0 || docList.Count == 0) return new();

        var tokenized = docList
            .Select(d => (Doc: d, Tokens: Tokenize($"{d.Title} {d.Type} {d.Content}")))
            .ToList();

        int n = tokenized.Count;
        var idf = queryTokens.ToDictionary(
            t => t,
            t => Math.Log(1 + (n + 1.0) / (tokenized.Count(x => x.Tokens.Contains(t)) + 0.5)));

        return tokenized
            .Select(x =>
            {
                double score = 0;
                foreach (var t in queryTokens)
                {
                    int tf = x.Tokens.Count(tok => tok == t);
                    if (tf > 0) score += (1 + Math.Log(tf)) * idf[t];
                }
                return (x.Doc, Score: score);
            })
            .Where(r => r.Score > 0)
            .OrderByDescending(r => r.Score)
            .ThenByDescending(r => r.Doc.Date)
            .Take(top)
            .ToList();
    }
}
