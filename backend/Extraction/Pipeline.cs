using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Backend.Extraction;

/// <summary>The provider-neutral wrapper: adapter -> provider (bounded retry) -> schema checks -> transaction gate.
/// Anything that does not pass the gate goes to the review queue (safe fallback); nothing else reaches downstream.</summary>
public class ExtractionPipeline(IEnumerable<IDocumentAdapter> adapters, IEnumerable<IExtractionProvider> providers, ILogger<ExtractionPipeline> log)
{
    public const string PromptVersion = "extract-prompt 1.0";

    public IReadOnlyList<IExtractionProvider> Providers { get; } = providers.ToList();
    public IReadOnlyList<IDocumentAdapter> Adapters { get; } = adapters.ToList();

    public async Task<Run> ProcessAsync(SchemaDef schema, ExtractionConfig cfg, string docName, string channel, string text, double? ocrQuality, string fault, CancellationToken ct)
    {
        var adapter = Adapters.First(a => a.Channel == channel);
        var provider = Providers.FirstOrDefault(p => p.Id == cfg.Provider && p.Available) ?? Providers[0];
        var doc = adapter.Normalize(text, ocrQuality);
        var run = new Run
        {
            Domain = schema.Domain, DocName = docName, Channel = channel, OriginalText = text, NormalizedText = doc.Text, AdapterNotes = doc.Notes,
            Record = new(provider.Id, provider.Model, provider.ModelVersion, PromptVersion, schema.Version, adapter.Name, adapter.Version, cfg.Version, cfg.MaxAttempts, DateTime.Now)
        };

        JsonObject? fields = null;
        for (int n = 1; n <= cfg.MaxAttempts && fields == null; n++)
        {
            var sw = Stopwatch.StartNew();
            var retry = true; string reason;
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter(cfg.TimeoutMs);
                var raw = await provider.ExtractAsync(doc, schema, n, fault, timeout.Token);
                fields = ReadShape(raw);
                reason = fields == null ? "Response was not the expected JSON shape" : "OK";
            }
            catch (ProviderException ex) { reason = ex.Message; retry = ex.Retry; }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested) { reason = $"Model call timed out after {cfg.TimeoutMs} ms"; }
            catch (HttpRequestException ex) { log.LogWarning(ex, "Extraction provider unreachable"); reason = "Provider could not be reached"; }
            run.Attempts.Add(new(n, fields != null ? "Success" : "Failed", reason, sw.ElapsedMilliseconds, DateTime.Now));
            if (!retry) break;
            if (fields == null && n < cfg.MaxAttempts) await Task.Delay(100 * n, ct);   // short back-off
        }

        run.Fields = schema.Fields.Select(d => Read(d, fields, doc)).ToList();
        if (fields == null)
        {
            var last = run.Attempts[^1].Reason;
            run.Outcome = "Failed";
            run.Reason = $"No usable response after {run.Attempts.Count} attempt(s): {last}";
            run.ReviewStatus = "Open";
            return run;
        }

        run.Issues = Validator.Check(schema, run.Fields, DateTime.Today, cfg.MinConfidence);
        if (run.Issues.Count == 0) { run.Outcome = "Accepted"; run.Reason = "All mandatory fields present and valid"; }
        else { run.Outcome = "NeedsReview"; run.Reason = string.Join("; ", run.Issues.Select(i => i.Message)); run.ReviewStatus = "Open"; }
        return run;
    }

    static JsonObject? ReadShape(string raw)
    {
        try { return JsonNode.Parse(raw)?["fields"] as JsonObject; }
        catch (JsonException) { return null; }
    }

    static ExtractedField Read(FieldDef d, JsonObject? fields, NormalizedDocument doc)
    {
        var x = new ExtractedField { Name = d.Name, Label = d.Label, Required = d.Required };
        if (fields?[d.Name] is not JsonObject o) return x;
        x.Value = o["value"]?.ToString();
        if (string.IsNullOrWhiteSpace(x.Value)) return x;
        x.Evidence = o["evidence"]?.ToString();
        double conf = o["confidence"] is JsonValue c && c.TryGetValue<double>(out var p) ? Math.Clamp(p, 0, 1) : 0.5;
        x.Confidence = Math.Round(conf * doc.OcrConfidence, 2);
        x.Status = "Extracted";

        // grounding: a value that is not written in the document was inferred, so it must be flagged
        static string Flat(string s) => Regex.Replace(s, @"\s+", "").ToLowerInvariant();
        var fixedToken = doc.CorrectedTokens.FirstOrDefault(t => Regex.IsMatch(x.Value!, $@"(?<![A-Za-z0-9]){Regex.Escape(t)}(?![0-9])", RegexOptions.IgnoreCase));
        if (!Flat(doc.Text).Contains(Flat(x.Value!))) { x.Status = "Inferred"; x.Note = "Value is not written in the document"; }
        else if (fixedToken != null) { x.Status = "Inferred"; x.Note = $"Read after an OCR correction ('{fixedToken}'); check it against the original"; }
        else if (x.Value!.Contains('?')) { x.Status = "Inferred"; x.Note = "Writing is unclear (marked with ?)"; }
        return x;
    }
}
