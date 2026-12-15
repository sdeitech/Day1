using System.Text;
using System.Text.RegularExpressions;
using Backend.Services.Llm;

namespace Backend.Rag;

/// <summary>
/// Enterprise knowledge agent (one engine, two domains). Pipeline:
///   1. access control  - only documents the user may read are ever candidates (before retrieval, ranking and the LLM)
///   2. resolve the subject (patient / vessel / parcel) among those documents; ask to clarify if ambiguous
///   3. retrieve + extract structured facts with their source lines (or BM25 search when no subject is named)
///   4. abstain deterministically when nothing supports an answer - the LLM is never asked to "fill the gap"
///   5. optional LLM rewrite of the already-grounded facts, then a deterministic grounding check; on any doubt fall back to the extractive answer
/// </summary>
public class RagAgent(RagCorpus corpus, AccessPolicy policy, TextCompleter llm, ILogger<RagAgent> log)
{
    const double MinSearchScore = 4.0;

    public DocViewDto? GetDoc(string docId, string userId)
    {
        var user = corpus.Users.FirstOrDefault(u => u.Id == userId);
        if (user is null) return null;
        var doc = corpus.Domains.Values.SelectMany(d => d.Docs).FirstOrDefault(d => d.Id == docId);
        if (doc is null || !policy.Allows(user, doc)) return null;      // same answer for "missing" and "forbidden": no existence leak
        return new DocViewDto(doc.Id, doc.Title, doc.Type, doc.Org, doc.Date.ToString("yyyy-MM-dd"), doc.Sensitivity.ToString(), doc.SubjectName, doc.Text);
    }

    public async Task<AskResponse?> AskAsync(AskRequest req, CancellationToken ct)
    {
        var data = corpus.Get(req.Domain);
        var user = corpus.Users.FirstOrDefault(u => u.Id == req.UserId && u.Domain.Equals(req.Domain, StringComparison.OrdinalIgnoreCase));
        if (data is null || user is null) return null;

        var cfg = data.Config;
        var q = req.Question.Trim();
        var ql = q.ToLowerInvariant();
        var steps = new List<TraceStep>
        {
            new("1. Identity", $"{user.Name} · {user.Role} · organisations: {string.Join(", ", user.Orgs.Select(Short))} · clearance: {user.Clearance}"),
        };

        // ---- 1. access control FIRST
        var authorized = data.Docs.Where(d => policy.Allows(user, d)).ToList();
        steps.Add(new("2. Access control", $"{authorized.Count:N0} of {data.Docs.Count:N0} documents are visible to this user. All others are excluded before retrieval, so they can never be quoted, summarised or sent to the LLM."));
        var authBySubject = authorized.GroupBy(d => d.SubjectId).ToDictionary(g => g.Key, g => g.ToList());

        // ---- 2. resolve the subject
        var (subjectId, clarify, named) = ResolveSubject(q, ql, data, authBySubject);
        var keys = cfg.Synonyms.Where(kv => kv.Value.Any(p => HasPhrase(ql, p))).Select(kv => kv.Key).ToList();
        var wantsSummary = Regex.IsMatch(ql, @"summar|overview|profile|tell me about|everything|chart review|voyage history|history of");
        var wantsTrend = Regex.IsMatch(ql, @"trend|over time|history|previous|earlier|all values");
        var intent = subjectId != null ? (keys.Count > 0 && !wantsSummary ? "lookup" : "summary") : (named == null && clarify == null ? "search" : "lookup");

        // blocked-by-policy count for the trace (demo transparency only - not shown to end users in a real deployment)
        var blocked = CountBlocked(q, ql, data, subjectId, authBySubject);
        if (blocked > 0) steps.Add(new("3. Policy check (demo trace)", $"{blocked} document(s) matching this request were blocked by the access policy and were NOT used."));

        if (clarify != null)
        {
            steps.Add(new("3. Subject", "Ambiguous: several authorised records match - asking the user to be specific."));
            return Respond("clarify", clarify, new(), null, intent, keys, authorized.Count, blocked, new(), "n/a", steps, "extractive");
        }

        // ---- 3a. a named subject that is not visible / not present
        if (subjectId == null && named != null)
        {
            steps.Add(new("3. Subject", $"No {cfg.SubjectNoun} matching \"{named}\" exists in the documents this user may read."));
            return Respond("not_available",
                $"Not available: I couldn't find any {cfg.SubjectNoun} matching \"{named}\" in the documents you are authorized to access. I won't guess or invent information.",
                new(), null, intent, keys, authorized.Count, blocked, new(), "n/a (nothing retrieved, LLM not called)", steps, "abstained");
        }

        // ---- 3b. no subject named: lexical search over authorised documents
        if (subjectId == null)
        {
            var terms = Bm25Index.QueryTerms(q);
            var hits = data.Index.Search(authorized, terms, 5).Where(h => h.Score >= MinSearchScore).ToList();
            steps.Add(new("3. Retrieval", $"BM25 search over {authorized.Count:N0} authorised documents for [{string.Join(", ", terms)}]: {hits.Count} document(s) above the relevance threshold ({MinSearchScore})."));
            if (hits.Count == 0)
                return Respond("not_available", "Not available: nothing in the documents you are authorized to access answers this question. I won't guess or invent information.",
                    new(), null, intent, keys, authorized.Count, blocked, new(), "n/a (nothing retrieved, LLM not called)", steps, "abstained");
            var cs = new Cites();
            var sbs = new StringBuilder("Closest matching documents (no single " + cfg.SubjectNoun + " was named in the question):");
            foreach (var h in hits)
            {
                var line = BestLine(h.Doc, terms);
                sbs.Append($"\n• {h.Doc.Title}: {line} [{cs.Add(h.Doc, line)}]");
            }
            return Respond("answered", sbs.ToString(), cs.ToDtos(), null, intent, keys, authorized.Count, blocked,
                hits.Select(h => new RetrievedDto(h.Doc.Id, h.Doc.Title, Math.Round(h.Score, 2))).ToList(), "n/a (search results are verbatim source lines)", steps, "extractive");
        }

        // ---- 3c. subject found: structured fact retrieval
        var docs = authBySubject[subjectId];
        var subjectName = data.SubjectNames[subjectId];
        var label = subjectName.Contains(subjectId) ? subjectName : $"{subjectName} ({subjectId})";
        steps.Add(new("3. Subject", $"Resolved to {label}: {docs.Count} authorised document(s) ({string.Join(", ", docs.Select(d => d.Type).Distinct())})."));
        steps.Add(new("4. Intent", intent == "summary" ? "Summary of the subject" : $"Lookup: {string.Join(", ", keys.Select(k => cfg.Labels.GetValueOrDefault(k, k)))}" + (wantsTrend ? " (trend)" : "")));

        var cites = new Cites();
        var lines = new List<string>();
        var missing = new List<string>();
        var used = new Dictionary<string, int>();

        List<(RagDoc Doc, RagFact Fact)> Items(string k) => docs
            .SelectMany(d => d.Facts.Where(f => f.Key == k).Select(f => (Doc: d, Fact: f)))
            .OrderByDescending(x => x.Fact.Date).ThenBy(x => x.Doc.Id).ToList();

        string WithDate(RagFact f) => cfg.Key == "HSS" ? $" ({f.Date:yyyy-MM-dd})" : "";

        string Line(string k, bool allowTrend)
        {
            var items = Items(k);
            if (items.Count == 0) return "";
            var lab = cfg.Labels.GetValueOrDefault(k, k);
            if (cfg.MultiKeys.Contains(k))
            {
                var latest = items[0].Doc;
                var set = items.Where(x => x.Doc.Id == latest.Id).ToList();
                var refs = string.Join("", set.Select(x => $"[{cites.Add(x.Doc, x.Fact.Line)}]").Distinct());
                used[latest.Id] = used.GetValueOrDefault(latest.Id) + set.Count;
                return $"{Cap(lab)}: {string.Join("; ", set.Select(x => x.Fact.Value))}{WithDate(set[0].Fact)} {refs}";
            }
            int take = allowTrend && wantsTrend ? Math.Min(6, items.Count) : 1;
            var head = items[0];
            used[head.Doc.Id] = used.GetValueOrDefault(head.Doc.Id) + 1;
            var sb = new StringBuilder();
            if (take > 1)
            {
                sb.Append($"{Cap(lab)} trend (newest first): ");
                sb.Append(string.Join("; ", items.Take(take).Select(x => { used[x.Doc.Id] = used.GetValueOrDefault(x.Doc.Id) + 1; return $"{Fmt(x.Fact)}{WithDate(x.Fact)} [{cites.Add(x.Doc, x.Fact.Line)}]"; })));
            }
            else
            {
                sb.Append($"{(cfg.Key == "HSS" ? "Latest " + lab : Cap(lab))}: {Fmt(head.Fact)}{WithDate(head.Fact)} [{cites.Add(head.Doc, head.Fact.Line)}]");
                if (items.Count > 1 && cfg.Key == "HSS")
                {
                    var prev = items.Skip(1).Take(2).ToList();
                    sb.Append("; previous: " + string.Join("; ", prev.Select(x => { used[x.Doc.Id] = used.GetValueOrDefault(x.Doc.Id) + 1; return $"{Fmt(x.Fact)}{WithDate(x.Fact)} [{cites.Add(x.Doc, x.Fact.Line)}]"; })));
                }
            }
            return sb.ToString();
        }

        if (intent == "summary")
        {
            foreach (var k in cfg.SummaryKeys)
            {
                var l = Line(k, false);
                if (l.Length > 0) lines.Add(l);
            }
            // be explicit about expected-but-absent basics instead of silently skipping them
            var typeKeys = data.Docs.Where(d => docs.Any(x => x.Type == d.Type)).SelectMany(d => d.Facts.Select(f => f.Key)).ToHashSet();
            foreach (var k in cfg.SummaryKeys.Take(6).Where(typeKeys.Contains))
                if (Items(k).Count == 0) missing.Add(k);
        }
        else
        {
            foreach (var k in keys.Take(4))
            {
                var l = Line(k, true);
                if (l.Length > 0) lines.Add(l); else missing.Add(k);
            }
        }

        var checkedTypes = string.Join(", ", docs.Select(d => d.Type).Distinct());
        string MissingNote() => $"Not available: {string.Join(", ", missing.Select(k => cfg.Labels.GetValueOrDefault(k, k)))} could not be found for {label} in the documents you are authorized to access (checked {docs.Count} document(s): {checkedTypes}). I won't estimate or guess a value.";

        var retrieved = docs.Where(d => used.ContainsKey(d.Id)).Select(d => new RetrievedDto(d.Id, d.Title, used[d.Id])).ToList();
        if (lines.Count == 0)
        {
            steps.Add(new("5. Abstain", "The requested fact is not present in any authorised document - answering \"not available\" without calling the LLM."));
            return Respond("not_available", missing.Count > 0 ? MissingNote() : $"Not available: I found {label} but none of the documents you are authorized to access contain information that answers this question.",
                new(), label, intent, keys, authorized.Count, blocked, retrieved, "n/a (nothing retrieved, LLM not called)", steps, "abstained");
        }

        var body = new StringBuilder(label).Append('\n').Append(string.Join("\n", lines.Select(l => "• " + l)));
        if (missing.Count > 0) body.Append("\n• ").Append(intent == "summary" ? $"Not found in the documents you are authorized to access: {string.Join(", ", missing.Select(k => cfg.Labels.GetValueOrDefault(k, k)))}." : MissingNote());
        var extractive = body.ToString();
        steps.Add(new("5. Facts", $"{lines.Count} fact group(s) copied from {cites.Count} source document(s); every line keeps its citation."));

        // ---- 5. optional LLM rewrite + deterministic grounding check
        var finalAnswer = extractive;
        var mode = "extractive";
        var grounding = "n/a (extractive answer: every statement is a copy of a source line)";
        if (req.UseLlm && llm.Available)
        {
            try
            {
                var factsText = string.Join("\n", lines) + (missing.Count > 0 ? "\n" + (intent == "summary" ? $"Not found in the available documents: {string.Join(", ", missing.Select(k => cfg.Labels.GetValueOrDefault(k, k)))}." : MissingNote()) : "");
                var prompt = $"Question: {q}\n\nSubject: {label}\n\nFACTS (each line ends with its citation markers):\n{factsText}";
                var system = "You write short, accurate answers for authorised staff. Rewrite the FACTS as a concise answer (maximum 90 words, short sentences or a short list). " +
                             "Use ONLY the facts provided. Never add, infer, round or convert any number, date, name or diagnosis. Keep the citation markers like [1] next to the facts they support. " +
                             "If the facts say something is not available or not recorded, say exactly that. Do not give medical or legal advice.";
                steps.Add(new("6. LLM", $"Rewriting the grounded facts with {llm.ModelName} (temperature 0). Only these facts are sent."));
                var text = await llm.CompleteAsync(system, prompt, 260, ct);
                var problem = CheckGrounding(text, factsText + "\n" + label, cites.Count);
                if (problem == null) { finalAnswer = label + "\n" + text.Trim(); mode = "llm-grounded"; grounding = "passed: every number/date is in the sources and every citation exists"; }
                else { mode = "extractive (LLM answer rejected)"; grounding = "rejected: " + problem + " → extractive answer used instead"; }
                steps.Add(new("7. Grounding check", grounding));
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogWarning(ex, "RAG LLM step failed");
                mode = "extractive (LLM unavailable)";
                grounding = "LLM call failed → extractive answer used";
                steps.Add(new("6. LLM", $"Unavailable ({ex.Message.Split('\n')[0]}). Falling back to the extractive answer."));
            }
        }
        else steps.Add(new("6. LLM", req.UseLlm ? "No LLM configured - extractive answer used." : "LLM summary switched off - extractive answer used."));

        return Respond("answered", finalAnswer, cites.ToDtos(), label, intent, keys, authorized.Count, blocked, retrieved, grounding, steps, mode);
    }

    // ================================================================= helpers
    static AskResponse Respond(string status, string answer, List<CitationDto> cites, string? subject, string intent, List<string> keys, int authorized, int blocked,
        List<RetrievedDto> retrieved, string grounding, List<TraceStep> steps, string mode) =>
        new(status, answer, cites, new RagTrace(subject, intent, keys, authorized, blocked, retrieved, grounding, steps), mode);

    static string Short(string org) => org.Contains('–') ? org.Split('–').Last().Trim() : org;
    static string Cap(string s) => s.Length == 0 ? s : char.ToUpperInvariant(s[0]) + s[1..];
    static string Fmt(RagFact f) => f.Value + (string.IsNullOrEmpty(f.Unit) ? "" : " " + f.Unit) + (f.Flag == "H" ? " (high)" : f.Flag == "L" ? " (low)" : "");
    static bool HasPhrase(string ql, string phrase) => Regex.IsMatch(ql, $@"(?<![a-z0-9]){Regex.Escape(phrase)}(?![a-z0-9])");

    static string BestLine(RagDoc d, List<string> terms) =>
        d.Text.Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0)
            .OrderByDescending(l => terms.Count(t => l.Contains(t, StringComparison.OrdinalIgnoreCase))).ThenBy(l => l.Length).First();

    /// <summary>Resolves the subject only among AUTHORISED subjects. Same outcome for "does not exist" and "not allowed".</summary>
    static (string? Id, string? Clarify, string? Named) ResolveSubject(string q, string ql, DomainData data, Dictionary<string, List<RagDoc>> auth)
    {
        var cfg = data.Config;
        var idm = Regex.Match(q, cfg.IdPattern, RegexOptions.IgnoreCase);
        if (idm.Success)
        {
            var id = idm.Value.ToUpperInvariant();
            return auth.ContainsKey(id) ? (id, null, null) : (null, null, id);
        }

        // full-name match (also "Meridian" for "SS Meridian")
        var full = new List<string>();
        foreach (var id in auth.Keys)
        {
            var name = data.SubjectNames[id].ToLowerInvariant();
            var bare = Regex.Replace(name, @"^(ss|rms|hms)\s+", "");
            if (HasPhrase(ql, name) || (bare != name && HasPhrase(ql, bare))) full.Add(id);
        }
        if (full.Count == 1) return (full[0], null, null);
        if (full.Count > 1)
            return (null, $"More than one record matches your question. Which one do you mean?\n" + string.Join("\n", full.Take(6).Select(i => $"• {data.SubjectNames[i]} ({i})")), null);

        if (cfg.SubjectNoun == "patient")
        {
            // a full "First Last" name that is not among the authorised patients is reported as not found - never replaced by
            // someone else who merely shares the surname
            var firsts = data.SubjectNames.Values.Select(n => n.Split(' ')[0]).ToHashSet(StringComparer.OrdinalIgnoreCase);
            var toks = Regex.Matches(q, @"\b[A-Z][a-z'’\-]+\b").ToList();
            for (var i = 0; i + 1 < toks.Count; i++)
                if (firsts.Contains(toks[i].Value) && toks[i + 1].Index == toks[i].Index + toks[i].Length + 1)
                    return (null, null, toks[i].Value + " " + toks[i + 1].Value);
        }

        // surname only (HSS): capitalised words in the question compared with authorised patients' surnames
        if (cfg.SubjectNoun == "patient")
        {
            var caps = Regex.Matches(q, @"\b[A-Z][a-z'’\-]{2,}\b").Select(m => m.Value).Distinct().ToList();
            foreach (var cap in caps)
            {
                var cand = auth.Keys.Where(id => data.SubjectNames[id].EndsWith(" " + cap, StringComparison.OrdinalIgnoreCase)).ToList();
                if (cand.Count == 1) return (cand[0], null, null);
                if (cand.Count > 1)
                    return (null, $"More than one patient has the surname \"{cap}\". Please give the patient ID or full name:\n" + string.Join("\n", cand.Take(6).Select(i => $"• {data.SubjectNames[i]} ({i})")), null);
            }
        }

        // a named entity we could not match ("... of John Doe", "... for SS Unknown")
        var nm = Regex.Match(q, @"(?:\bof|\bfor|\babout|\bpatient|\bvessel|\bship|\bparcel)\s+((?:SS|RMS|HMS)?\s*[A-Z][\w.'’\-]*(?:\s+[A-Z][\w.'’\-]*)*)");
        if (nm.Success) return (null, null, nm.Groups[1].Value.Trim());
        return (null, null, null);
    }

    /// <summary>For the demo trace: how many documents about the asked-for subject the policy removed.</summary>
    static int CountBlocked(string q, string ql, DomainData data, string? subjectId, Dictionary<string, List<RagDoc>> auth)
    {
        if (subjectId != null) return data.BySubject[subjectId].Count - auth[subjectId].Count;
        var idm = Regex.Match(q, data.Config.IdPattern, RegexOptions.IgnoreCase);
        if (idm.Success && data.BySubject.TryGetValue(idm.Value.ToUpperInvariant(), out var byId)) return byId.Count;
        foreach (var (id, name) in data.SubjectNames)
            if (!auth.ContainsKey(id) && HasPhrase(ql, name.ToLowerInvariant())) return data.BySubject[id].Count;
        return 0;
    }

    /// <summary>Deterministic guard against hallucination: returns null when the LLM text is fully supported by the facts.</summary>
    static string? CheckGrounding(string text, string facts, int maxCite)
    {
        if (string.IsNullOrWhiteSpace(text)) return "empty answer";
        if (text.Length > 1500) return "answer too long";
        var cites = Regex.Matches(text, @"\[(\d+)\]").Select(m => int.Parse(m.Groups[1].Value)).ToList();
        if (cites.Count == 0) return "no citations";
        if (cites.Any(c => c < 1 || c > maxCite)) return "cites a source that does not exist";
        var stripped = Regex.Replace(text, @"\[\d+\]", " ");
        foreach (Match m in Regex.Matches(stripped, @"\d[\d,./:\-]*\d|\d"))
        {
            var n = m.Value.TrimEnd('.', ',', '-', '/', ':');
            if (!facts.Contains(n, StringComparison.Ordinal)) return $"number/date \"{n}\" is not in the sources";
        }
        return null;
    }

    sealed class Cites
    {
        readonly List<(RagDoc Doc, List<string> Lines)> _items = new();
        public int Count => _items.Count;
        public int Add(RagDoc d, string line)
        {
            var i = _items.FindIndex(x => x.Doc.Id == d.Id);
            if (i < 0) { _items.Add((d, new List<string>())); i = _items.Count - 1; }
            if (!_items[i].Lines.Contains(line)) _items[i].Lines.Add(line);
            return i + 1;
        }
        public List<CitationDto> ToDtos() => _items.Select((x, i) =>
            new CitationDto(i + 1, x.Doc.Id, x.Doc.Title, x.Doc.Type, x.Doc.Org, x.Doc.Date.ToString("yyyy-MM-dd"), string.Join(" · ", x.Lines.Take(3)))).ToList();
    }
}
