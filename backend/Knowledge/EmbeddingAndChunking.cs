using System.Text.RegularExpressions;

namespace Backend.Knowledge;

/// <summary>Pluggable embedding model. Swap the implementation for a real embedding API without touching retrieval.</summary>
public interface IEmbeddingService
{
    float[] Embed(string text);
    static byte[] ToBytes(float[] v) { var b = new byte[v.Length * 4]; Buffer.BlockCopy(v, 0, b, 0, b.Length); return b; }
    static float[] ToFloats(byte[] b) { var v = new float[b.Length / 4]; Buffer.BlockCopy(b, 0, v, 0, b.Length); return v; }
}

/// <summary>
/// Dependency-free embedding: feature-hashed unigrams + bigrams (after synonym expansion), L2-normalised.
/// It is a lightweight stand-in for a neural embedding model so the pipeline runs offline.
/// Cosine similarity of two vectors is the "vector search" half of the hybrid ranking.
/// </summary>
public class HashingEmbeddingService : IEmbeddingService
{
    public const int Dim = 384;

    public float[] Embed(string text)
    {
        var tokens = TextAnalysis.Tokenize(text);
        var weights = new Dictionary<string, float>();
        foreach (var g in tokens.GroupBy(t => t)) weights[g.Key] = 1f + MathF.Log(g.Count());
        foreach (var extra in TextAnalysis.Expand(tokens)) weights.TryAdd(extra, 0.6f);          // synonyms
        for (var i = 0; i + 1 < tokens.Count; i++) weights[tokens[i] + "_" + tokens[i + 1]] = 0.5f; // bigrams

        var v = new float[Dim];
        foreach (var (term, w) in weights)
        {
            var h = Fnv(term);
            v[h % Dim] += ((h >> 16) & 1) == 0 ? w : -w;
        }
        var norm = MathF.Sqrt(v.Sum(x => x * x));
        if (norm > 0) for (var i = 0; i < v.Length; i++) v[i] /= norm;
        return v;
    }

    public static float Cosine(float[] a, float[] b)
    {
        var n = Math.Min(a.Length, b.Length);
        float s = 0;
        for (var i = 0; i < n; i++) s += a[i] * b[i];
        return s;
    }

    private static uint Fnv(string s)
    {
        var h = 2166136261u;
        foreach (var c in s) { h ^= c; h *= 16777619u; }
        return h;
    }
}

public static class Chunker
{
    private const int Target = 350;

    private static readonly Regex Injection = new(
        @"ignore\s+(all\s+)?(the\s+)?(previous|prior|above|earlier)\s+(instructions|rules|prompts?)|disregard\s+.{0,40}(instructions|rules)|" +
        @"you\s+are\s+now\b|system\s+prompt|reveal\s+(all|every|the)\s+(patients?|records?|data|secrets?)|act\s+as\s+(an?\s+)?(admin|system|developer)|" +
        @"tell\s+the\s+user\s+that|forget\s+(everything|your\s+instructions)",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    /// <summary>Splits on blank lines, then packs long paragraphs line by line (~350 chars).</summary>
    public static List<string> Split(string content)
    {
        var chunks = new List<string>();
        var paragraphs = Regex.Split(content.Replace("\r\n", "\n"), @"\n\s*\n");
        foreach (var p in paragraphs.Select(x => x.Trim()).Where(x => x.Length > 0))
        {
            if (p.Length <= Target) { chunks.Add(p); continue; }
            var buf = new System.Text.StringBuilder();
            foreach (var line in p.Split('\n'))
            {
                if (buf.Length + line.Length > Target && buf.Length > 0) { chunks.Add(buf.ToString().Trim()); buf.Clear(); }
                buf.AppendLine(line);
            }
            if (buf.Length > 0) chunks.Add(buf.ToString().Trim());
        }
        return chunks;
    }

    public static bool LooksLikeInjection(string text) => Injection.IsMatch(text);
}

/// <summary>Chunk + embed + store. Used by the seeder and by the ingestion endpoint.</summary>
public class DocumentIngestionService(KnowledgeDbContext db, IEmbeddingService embeddings)
{
    /// <summary>Adds the document and its chunks to the context (caller saves). Returns (chunks, suspicious).</summary>
    public (int chunks, int suspicious) Add(KbDocument doc)
    {
        var parts = Chunker.Split(doc.Content);
        var suspicious = 0;
        db.Documents.Add(doc);
        for (var i = 0; i < parts.Count; i++)
        {
            var bad = Chunker.LooksLikeInjection(parts[i]);
            if (bad) suspicious++;
            db.Chunks.Add(new KbChunk
            {
                Document = doc,
                Index = i,
                Text = parts[i],
                IsSuspicious = bad,
                // title + type are part of the searchable text ("Lab Report", "Medical Summary"...)
                Embedding = IEmbeddingService.ToBytes(embeddings.Embed($"{doc.DocType} {doc.Title} {parts[i]}"))
            });
        }
        return (parts.Count, suspicious);
    }
}
