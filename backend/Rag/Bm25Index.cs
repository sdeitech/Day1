using System.Text.RegularExpressions;

namespace Backend.Rag;

/// <summary>Small in-memory BM25 index (lexical retrieval). Scoring only ever looks at the candidate set it is given.</summary>
public class Bm25Index
{
    const double K1 = 1.5, B = 0.75;
    static readonly HashSet<string> Stop = new(StringComparer.OrdinalIgnoreCase)
    {
        "a","an","the","of","for","to","in","on","at","is","are","was","were","what","which","who","whom","when","where","how","show","give","me","tell","about",
        "and","or","with","from","by","please","latest","recent","last","current","all","any","do","does","did","has","have","had","patient","can","you","it","this","that","as","be",
    };

    readonly List<RagDoc> _docs;
    readonly List<Dictionary<string, int>> _tf = new();
    readonly List<int> _len = new();
    readonly Dictionary<string, int> _df = new();
    readonly double _avg;

    public Bm25Index(List<RagDoc> docs)
    {
        _docs = docs;
        foreach (var d in docs)
        {
            var toks = Tokenize($"{d.Title} {d.SubjectName} {d.SubjectId} {d.Type} {d.Text}");
            var tf = new Dictionary<string, int>();
            foreach (var t in toks) tf[t] = tf.GetValueOrDefault(t) + 1;
            _tf.Add(tf); _len.Add(toks.Count);
            foreach (var t in tf.Keys) _df[t] = _df.GetValueOrDefault(t) + 1;
        }
        _avg = _len.Count == 0 ? 1 : _len.Average();
    }

    public static List<string> Tokenize(string s) =>
        Regex.Matches(s.ToLowerInvariant(), @"[a-z0-9][a-z0-9\-/\.]*[a-z0-9]|[a-z0-9]").Select(m => m.Value.Trim('.', '-', '/')).Where(t => t.Length > 0).ToList();

    public static List<string> QueryTerms(string q) => Tokenize(q).Where(t => !Stop.Contains(t)).Distinct().ToList();

    /// <summary>Ranks only the given candidate documents (already filtered by access control).</summary>
    public List<(RagDoc Doc, double Score, int Matched)> Search(IEnumerable<RagDoc> candidates, List<string> terms, int top)
    {
        var index = new Dictionary<string, int>();
        for (var i = 0; i < _docs.Count; i++) index[_docs[i].Id] = i;
        var n = _docs.Count;
        var res = new List<(RagDoc, double, int)>();
        foreach (var d in candidates)
        {
            var i = index[d.Id];
            double score = 0; var matched = 0;
            foreach (var t in terms)
            {
                if (!_tf[i].TryGetValue(t, out var f)) continue;
                matched++;
                var df = _df.GetValueOrDefault(t, 0);
                var idf = Math.Log(1 + (n - df + 0.5) / (df + 0.5));
                score += idf * (f * (K1 + 1)) / (f + K1 * (1 - B + B * _len[i] / _avg));
            }
            if (matched > 0) res.Add((d, score, matched));
        }
        return res.OrderByDescending(r => r.Item2).Take(top).ToList();
    }
}
