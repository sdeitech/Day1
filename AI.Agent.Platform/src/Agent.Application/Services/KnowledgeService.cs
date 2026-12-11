using System.Text;
using System.Text.RegularExpressions;
using Agent.Application.Abstractions;
using Agent.Domain.Entities;
using Agent.Domain.Enums;
using Agent.Domain.Exceptions;
using Agent.Shared.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Agent.Application.Services;

/// <summary>
/// Tenant- and agent-scoped retrieval over approved documents. Uses embeddings (cosine similarity) when an
/// embedding provider is configured, otherwise keyword scoring. MVP-scale: similarity is computed in-process;
/// the pgvector migration path is documented in docs/05-Knowledge-Base.md.
/// </summary>
public sealed partial class KnowledgeService(
    IAgentDbContext db,
    ITenantContext tenant,
    ICurrentUser user,
    IEnumerable<IDocumentTextExtractor> extractors,
    ILLMProviderFactory llm,
    IAuditService audit,
    ILogger<KnowledgeService> logger) : IKnowledgeService
{
    private const int ChunkSize = 900;
    private const int ChunkOverlap = 150;
    private const int MaxDocumentChars = 500_000;
    private const int MaxChunksScanned = 5000;

    public async Task<KnowledgeDocument> IngestAsync(string agentKey, string title, string fileName, string contentType, Stream content, CancellationToken ct)
    {
        var extractor = extractors.FirstOrDefault(e => e.Supports(fileName, contentType))
                        ?? throw new ValidationException("Unsupported file type. Upload .txt, .md or .pdf files.");
        if (!await db.AgentConfigurations.AnyAsync(a => a.Key == agentKey, ct))
            throw new NotFoundException("Agent", agentKey);

        var text = await extractor.ExtractAsync(content, fileName, ct);
        if (text.Length > MaxDocumentChars) throw new ValidationException("Document is too large.");
        if (string.IsNullOrWhiteSpace(text)) throw new ValidationException("No text could be extracted from the document.");

        var previousVersion = await db.KnowledgeDocuments
            .Where(d => d.AgentKey == agentKey && d.Title == title && !d.IsDeleted)
            .OrderByDescending(d => d.Version).FirstOrDefaultAsync(ct);

        var document = new KnowledgeDocument
        {
            TenantId = tenant.TenantId,
            AgentKey = agentKey,
            Title = title,
            FileName = Path.GetFileName(fileName),
            ContentType = contentType,
            RawText = text,
            ContentHash = Hashing.Sha256(text),
            Version = (previousVersion?.Version ?? 0) + 1,
            CreatedBy = user.UserId,
        };
        if (previousVersion is not null) previousVersion.IsDeleted = true; // new version replaces the old one
        db.KnowledgeDocuments.Add(document);
        await db.SaveChangesAsync(ct);

        await IndexAsync(document, ct);
        await audit.LogAsync("knowledge.uploaded", nameof(KnowledgeDocument), document.Id.ToString(), new { agentKey, title, document.Version }, ct);
        return document;
    }

    public async Task<KnowledgeDocument> ReindexAsync(Guid documentId, CancellationToken ct)
    {
        var document = await db.KnowledgeDocuments.FirstOrDefaultAsync(d => d.Id == documentId && !d.IsDeleted, ct)
                       ?? throw new NotFoundException("KnowledgeDocument", documentId.ToString());
        await IndexAsync(document, ct);
        await audit.LogAsync("knowledge.reindexed", nameof(KnowledgeDocument), document.Id.ToString(), null, ct);
        return document;
    }

    public async Task DeleteAsync(Guid documentId, CancellationToken ct)
    {
        var document = await db.KnowledgeDocuments.FirstOrDefaultAsync(d => d.Id == documentId, ct)
                       ?? throw new NotFoundException("KnowledgeDocument", documentId.ToString());
        document.IsDeleted = true;
        document.UpdatedAt = DateTime.UtcNow;
        var chunks = await db.KnowledgeChunks.Where(c => c.DocumentId == documentId).ToListAsync(ct);
        db.KnowledgeChunks.RemoveRange(chunks);
        await db.SaveChangesAsync(ct);
        await audit.LogAsync("knowledge.deleted", nameof(KnowledgeDocument), document.Id.ToString(), null, ct);
    }

    public async Task<IReadOnlyList<KnowledgeSearchResult>> SearchAsync(string agentKey, string query, int topK, CancellationToken ct)
    {
        var chunks = await db.KnowledgeChunks.AsNoTracking()
            .Where(c => c.AgentKey == agentKey)
            .Join(db.KnowledgeDocuments.Where(d => !d.IsDeleted && d.Status == KnowledgeDocumentStatus.Indexed),
                c => c.DocumentId, d => d.Id, (c, d) => new { Chunk = c, d.Title })
            .OrderBy(x => x.Chunk.DocumentId).ThenBy(x => x.Chunk.ChunkIndex)
            .Take(MaxChunksScanned).ToListAsync(ct);
        if (chunks.Count == 0) return [];

        float[]? queryVector = null;
        var embedder = llm.GetEmbeddingProvider();
        if (embedder is not null && chunks.Any(c => c.Chunk.Embedding is not null))
        {
            try { queryVector = (await embedder.EmbedAsync([query], ct))[0]; }
            catch (Exception ex) when (ex is not OperationCanceledException) { logger.LogWarning(ex, "Query embedding failed; using keyword search"); }
        }

        var terms = Tokenize(query);
        return [.. chunks
            .Select(c =>
            {
                var keyword = KeywordScore(terms, c.Chunk.Content);
                var semantic = queryVector is not null && c.Chunk.Embedding is { } e && e.Length == queryVector.Length ? Cosine(queryVector, e) : 0;
                var score = queryVector is not null ? semantic * 0.8 + keyword * 0.2 : keyword;
                return new KnowledgeSearchResult(c.Chunk.DocumentId, c.Title, c.Chunk.ChunkIndex, c.Chunk.Content, score);
            })
            .Where(r => r.Score > (queryVector is not null ? 0.35 : 0.05))
            .OrderByDescending(r => r.Score)
            .Take(topK)];
    }

    private async Task IndexAsync(KnowledgeDocument document, CancellationToken ct)
    {
        var old = await db.KnowledgeChunks.Where(c => c.DocumentId == document.Id).ToListAsync(ct);
        db.KnowledgeChunks.RemoveRange(old);

        var pieces = Chunk(document.RawText);
        float[][]? vectors = null;
        var embedder = llm.GetEmbeddingProvider();
        if (embedder is not null)
        {
            try
            {
                var list = new List<float[]>();
                foreach (var batch in pieces.Chunk(32)) list.AddRange(await embedder.EmbedAsync(batch, ct));
                vectors = [.. list];
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Embedding generation failed for document {DocumentId}; keyword search only", document.Id);
            }
        }

        for (var i = 0; i < pieces.Count; i++)
        {
            db.KnowledgeChunks.Add(new KnowledgeChunk
            {
                TenantId = document.TenantId,
                DocumentId = document.Id,
                AgentKey = document.AgentKey,
                ChunkIndex = i,
                Content = pieces[i],
                Embedding = vectors?[i],
            });
        }
        document.Status = KnowledgeDocumentStatus.Indexed;
        document.Error = null;
        document.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
    }

    internal static List<string> Chunk(string text)
    {
        var normalized = WhitespaceRegex().Replace(text.Replace("\r\n", "\n"), " ").Trim();
        var paragraphs = normalized.Split("\n\n", StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        var chunks = new List<string>();
        var current = new StringBuilder();
        foreach (var paragraph in paragraphs)
        {
            if (current.Length + paragraph.Length > ChunkSize && current.Length > 0)
            {
                chunks.Add(current.ToString().Trim());
                var tail = current.ToString();
                current.Clear().Append(tail[Math.Max(0, tail.Length - ChunkOverlap)..]).Append(' ');
            }
            if (paragraph.Length > ChunkSize)
            {
                for (var i = 0; i < paragraph.Length; i += ChunkSize - ChunkOverlap)
                    chunks.Add(paragraph.Substring(i, Math.Min(ChunkSize, paragraph.Length - i)));
                continue;
            }
            current.Append(paragraph).Append("\n\n");
        }
        if (current.ToString().Trim().Length > 0) chunks.Add(current.ToString().Trim());
        return chunks;
    }

    private static HashSet<string> Tokenize(string text) =>
        [.. WordRegex().Matches(text.ToLowerInvariant()).Select(m => m.Value).Where(w => w.Length > 2 && !StopWords.Contains(w))];

    private static double KeywordScore(HashSet<string> terms, string content)
    {
        if (terms.Count == 0) return 0;
        var words = Tokenize(content);
        return (double)terms.Count(words.Contains) / terms.Count;
    }

    private static double Cosine(float[] a, float[] b)
    {
        double dot = 0, na = 0, nb = 0;
        for (var i = 0; i < a.Length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
        return na == 0 || nb == 0 ? 0 : dot / (Math.Sqrt(na) * Math.Sqrt(nb));
    }

    private static readonly HashSet<string> StopWords = ["the", "and", "for", "are", "you", "your", "what", "how", "can", "with", "that", "this", "from", "have", "does", "about", "when", "will"];

    [GeneratedRegex(@"[ \t]+")]
    private static partial Regex WhitespaceRegex();

    [GeneratedRegex(@"[a-z0-9]+")]
    private static partial Regex WordRegex();
}
