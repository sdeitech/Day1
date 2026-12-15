using Microsoft.EntityFrameworkCore;

namespace Backend.Knowledge;

public class Candidate
{
    public KbChunk Chunk { get; init; } = null!;
    public KbDocument Doc { get; init; } = null!;
    public HashSet<string> Tokens { get; set; } = new();
    public double Coverage { get; set; }
    public double Bm25 { get; set; }
    public double Vector { get; set; }
    public double Score { get; set; }
    public string Text => Chunk.Text;
}

/// <summary>
/// Hybrid retrieval. Step 1 loads ONLY chunks the user is authorized to read (organization, access group, optional patient and
/// date filters are part of the SQL query, evaluated before any scoring and before anything can reach the LLM).
/// Step 2 ranks them with BM25 keyword score + embedding cosine similarity (+ a small recency boost).
/// </summary>
public class HybridRetriever(KnowledgeDbContext db, IEmbeddingService embeddings)
{
    public async Task<List<Candidate>> LoadAuthorizedAsync(AccessContext ctx, int? patientId, DateTime? from)
    {
        var groups = ctx.Groups.ToList();
        var q = db.Chunks.AsNoTracking().Include(c => c.Document)
            .Where(c => !c.IsSuspicious && c.Document!.OrganizationId == ctx.Org.Id && groups.Contains(c.Document.AccessGroup));
        if (patientId != null) q = q.Where(c => c.Document!.PatientId == patientId);
        if (from != null) q = q.Where(c => c.Document!.DocumentDate >= from);
        var rows = await q.ToListAsync();
        return rows.Select(c => new Candidate { Chunk = c, Doc = c.Document! }).ToList();
    }

    /// <summary>Scores and orders candidates. With no core terms (e.g. "summarize") everything is relevant, newest first.</summary>
    public List<Candidate> Rank(List<Candidate> cands, List<string> coreTerms, bool boostRecent, bool strict = true)
    {
        if (cands.Count == 0) return cands;

        foreach (var c in cands)
        {
            var toks = TextAnalysis.Tokenize($"{c.Doc.DocType} {c.Doc.Title} {c.Text}");
            c.Tokens = TextAnalysis.Expand(toks);
        }

        if (coreTerms.Count == 0)
        {
            foreach (var c in cands) { c.Coverage = 1; c.Score = 0.5 + 0.5 * Recency(c.Doc.DocumentDate, cands); }
            return cands.OrderByDescending(c => c.Doc.DocumentDate).ThenBy(c => c.Chunk.Index).ToList();
        }

        var qTerms = TextAnalysis.Expand(coreTerms);
        var qVec = embeddings.Embed(string.Join(' ', coreTerms));
        var n = cands.Count;
        var tfs = cands.Select(c => TextAnalysis.Tokenize($"{c.Doc.DocType} {c.Doc.Title} {c.Text}")
                         .GroupBy(t => t).ToDictionary(g => g.Key, g => g.Count())).ToList();
        var avgLen = Math.Max(1.0, tfs.Average(t => t.Values.Sum()));
        var df = qTerms.ToDictionary(t => t, t => cands.Count(c => c.Tokens.Contains(t)));

        for (var i = 0; i < n; i++)
        {
            var c = cands[i];
            var len = tfs[i].Values.Sum();
            double bm = 0;
            foreach (var t in qTerms)
            {
                var tf = tfs[i].TryGetValue(t, out var f) ? f : (c.Tokens.Contains(t) ? 1 : 0);   // synonyms count once
                if (tf == 0) continue;
                var idf = Math.Log(1 + (n - df[t] + 0.5) / (df[t] + 0.5));
                bm += idf * (tf * 2.5) / (tf + 1.5 * (1 - 0.75 + 0.75 * len / avgLen));
            }
            c.Bm25 = bm;
            c.Vector = HashingEmbeddingService.Cosine(qVec, IEmbeddingService.ToFloats(c.Chunk.Embedding));
            c.Coverage = coreTerms.Count(t => c.Tokens.Contains(t)) / (double)coreTerms.Count;
        }

        var maxBm = Math.Max(1e-9, cands.Max(c => c.Bm25));
        var maxVec = Math.Max(1e-9, cands.Max(c => c.Vector));
        foreach (var c in cands)
        {
            c.Score = 0.55 * (c.Bm25 / maxBm) + 0.45 * Math.Max(0, c.Vector / maxVec) * (c.Bm25 > 0 ? 1 : 0.4);
            if (boostRecent) c.Score += 0.1 * Recency(c.Doc.DocumentDate, cands);
        }

        // relevance gate: at least half of the question's key terms must be present in the chunk (exact-term evidence)
        var relevant = cands.Where(c => c.Coverage >= 0.5).ToList();
        // pointed questions keep only the best-covering chunks; broad "summarize" questions keep everything above the gate
        if (strict && relevant.Count > 0)
        {
            var best = relevant.Max(c => c.Coverage);
            relevant = relevant.Where(c => c.Coverage >= best - 1e-9).ToList();
        }
        return relevant.OrderByDescending(c => c.Score).ToList();
    }

    /// <summary>The lines of a chunk that actually contain the question's terms (falls back to the whole chunk).</summary>
    public static string BestLines(string chunkText, List<string> coreTerms, int max = 3)
    {
        if (coreTerms.Count == 0) return chunkText;
        var lines = chunkText.Replace("\r", "").Split('\n').Where(l => l.Trim().Length > 0).ToList();
        var scored = lines.Select((l, i) => (l, i, s: coreTerms.Count(t => TextAnalysis.Expand(TextAnalysis.Tokenize(l)).Contains(t))))
                          .Where(x => x.s > 0).OrderByDescending(x => x.s).ThenBy(x => x.i).Take(max).OrderBy(x => x.i).ToList();
        if (scored.Count == 0) return chunkText;

        // a matched heading line ("Laboratory results.") brings the value lines under it along
        static bool IsHeading(string l) => !l.Contains(':') && l.Trim().Length < 40;
        var keep = new SortedSet<int>();
        foreach (var x in scored)
        {
            keep.Add(x.i);
            if (!IsHeading(x.l)) continue;
            for (var j = x.i + 1; j < lines.Count && j <= x.i + 4 && !IsHeading(lines[j]); j++) keep.Add(j);
        }
        return string.Join("\n", keep.Select(i => lines[i].Trim()));
    }

    private static double Recency(DateTime d, List<Candidate> all)
    {
        var min = all.Min(c => c.Doc.DocumentDate); var max = all.Max(c => c.Doc.DocumentDate);
        return max == min ? 1 : (d - min).TotalDays / (max - min).TotalDays;
    }
}
