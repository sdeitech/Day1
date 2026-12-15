using System.Text;
using System.Text.RegularExpressions;

namespace Backend.Knowledge;

/// <summary>
/// The agent. Each search runs the same fixed, auditable steps; the LLM (if enabled) only ever writes the final summary
/// from sources that were already retrieved under the caller's permissions:
///   1 identify caller (done by the controller) -> 2 understand query -> 3 resolve patient among AUTHORIZED patients only ->
///   4 load authorized chunks (tenant + grant filter in SQL) -> 5a exact values from structured text OR 5b hybrid ranking ->
///   6 dedupe, order newest first, number sources -> 7 summarise with citations -> 8 abstain when nothing is found -> 9 audit.
/// </summary>
public class KnowledgeSearchService(
    KnowledgeDbContext db, KnowledgeAuth auth, HybridRetriever retriever, LlmAnswerGenerator llm,
    ILogger<KnowledgeSearchService> log)
{
    private const string NotFoundHss = "I could not find the requested information in the available patient records.";
    private const string NotFoundEss = "I could not find the requested information in the available archive records.";
    private const string PartialText = "I found some relevant information, but the requested records are incomplete.";

    public async Task<SearchResponse> SearchAsync(AccessContext ctx, SearchRequest req, CancellationToken ct)
    {
        var query = (req.Query ?? "").Trim();
        var parsed = QueryParser.Parse(query, DateTime.Today);
        var isHss = ctx.Org.Domain == "HSS";
        var notFound = isHss ? NotFoundHss : NotFoundEss;

        var resp = new SearchResponse
        {
            Query = query, Domain = ctx.Org.Domain, Organization = ctx.Org.Name,
            Understanding = new UnderstandingDto
            {
                Intent = parsed.Intent, Parameters = parsed.Parameters, DateRange = parsed.RangeLabel, ResponseType = parsed.ResponseType
            }
        };

        // ---- 3. patient resolution (HSS) - only among patients this user is authorized for
        Patient? patient = null;
        var patientNames = new Dictionary<int, Patient>();
        if (isHss)
        {
            var authorized = await auth.AuthorizedPatientsAsync(ctx);
            patientNames = authorized.ToDictionary(p => p.Id);
            var matches = ResolvePatients(query, req.PatientId, authorized);

            if (matches.Count == 1)
            {
                patient = matches[0];
                resp.PatientId = patient.Id; resp.PatientName = patient.Name;
                resp.Understanding.PatientResolution = "RESOLVED";
            }
            else if (matches.Count > 1)
            {
                resp.Understanding.PatientResolution = "AMBIGUOUS";
                resp.Status = "CLARIFICATION_NEEDED";
                resp.Summary = "More than one patient matches that name. Please choose which patient you mean.";
                resp.ClarificationOptions = matches.Select(Option).ToList();
                return await FinishAsync(ctx, resp);
            }
            else if (!parsed.CrossPatient)
            {
                resp.Understanding.PatientResolution = "NOT_RESOLVED";
                resp.Status = "CLARIFICATION_NEEDED";
                resp.Summary = "I could not match that to a patient you are authorized to access. Please choose a patient, or type the patient's name or MRN.";
                resp.ClarificationOptions = authorized.Take(8).Select(Option).ToList();
                return await FinishAsync(ctx, resp);
            }
            else resp.Understanding.PatientResolution = "ALL_AUTHORIZED_PATIENTS";
        }

        // ---- 4. authorized candidate chunks (tenant + grants + patient + date are SQL filters)
        var cands = await retriever.LoadAuthorizedAsync(ctx, patient?.Id, parsed.From);

        if (isHss && parsed.Parameters.Count > 0)
            await BuildReadingsAnswer(resp, parsed, cands, patient, patientNames, ct);
        else
            await BuildGeneralAnswer(resp, parsed, cands, patient, patientNames, ct);

        if (resp.Status == "NOT_AVAILABLE")
        {
            resp.Summary = notFound;
            resp.Confidence = "NONE";
            resp.Data.Clear(); resp.Sources.Clear();
        }
        return await FinishAsync(ctx, resp);
    }

    // =====================================================================================================
    // 5a. exact values (BP, temperature, pulse, HbA1c...) read from every authorized chunk in scope
    // =====================================================================================================
    private async Task BuildReadingsAnswer(SearchResponse resp, ParsedQuery q, List<Candidate> cands, Patient? patient,
                                           Dictionary<int, Patient> names, CancellationToken ct)
    {
        var chunks = cands.Select(c => (c.Doc, c.Text)).ToList();
        var range = RangeText(q);
        var sources = new Dictionary<int, SourceDto>();
        var verified = new StringBuilder();
        var summary = new StringBuilder();
        var anyFound = false;
        var missing = new List<string>();

        SourceDto Src(KbDocument d, string line)
        {
            if (!sources.TryGetValue(d.Id, out var s))
            {
                s = MakeSource(d, sources.Count + 1, names, line);
                sources[d.Id] = s;
            }
            return s;
        }

        foreach (var param in q.Parameters)
        {
            var label = ParameterExtractor.Label(param);
            var readings = ParameterExtractor.Extract(param, chunks)
                .OrderByDescending(r => r.Doc.DocumentDate).ThenByDescending(r => r.Doc.Id).ToList();

            if (readings.Count == 0)
            {
                missing.Add($"No {label} readings found{(range.Length > 0 ? " " + range : "")}.");
                continue;
            }

            // ---- cross-patient list ("patients with high BP")
            if (patient == null)
            {
                var latestPerPatient = readings.Where(r => r.Doc.PatientId != null)
                    .GroupBy(r => r.Doc.PatientId!.Value).Select(g => g.First()).ToList();
                var shown = q.WantsHigh ? latestPerPatient.Where(r => IsHigh(param, r) == true).ToList() : latestPerPatient;
                summary.AppendLine(q.WantsHigh
                    ? $"{label}: {shown.Count} of {latestPerPatient.Count} authorized patient(s) with a recorded reading{(range.Length > 0 ? " " + range : "")} have a latest value above the flag rule ({FlagRule(param)})."
                    : $"{label}: latest recorded value for {latestPerPatient.Count} authorized patient(s){(range.Length > 0 ? " " + range : "")}.");
                foreach (var r in shown.OrderByDescending(r => r.Doc.DocumentDate))
                {
                    var s = Src(r.Doc, r.Line);
                    var p = names.TryGetValue(r.Doc.PatientId!.Value, out var pp) ? pp : null;
                    summary.AppendLine($"- {p?.Name} (MRN {p?.Mrn}): {r.Display} on {F(r.Doc.DocumentDate)} [{s.Id}]");
                    resp.Data.Add(Point(r, s, p?.Name));
                    verified.AppendLine($"{p?.Name}: {label} {r.Display} on {F(r.Doc.DocumentDate)} [{s.Id}]");
                    anyFound = true;
                }
                if (q.WantsHigh && shown.Count == 0) anyFound = true;   // a real answer: nobody is above the rule
                continue;
            }

            // ---- single patient
            anyFound = true;
            var list = readings;
            if (q.Extreme != null)
            {
                var best = q.Extreme == "HIGHEST" ? readings.OrderByDescending(r => r.Num1).ThenByDescending(r => r.Num2 ?? 0).First()
                                                  : readings.OrderBy(r => r.Num1).ThenBy(r => r.Num2 ?? 0).First();
                var s = Src(best.Doc, best.Line);
                summary.AppendLine($"{label} for {patient.Name}{(range.Length > 0 ? " " + range : "")} - {(q.Extreme == "HIGHEST" ? "highest" : "lowest")} recorded: {best.Display} on {F(best.Doc.DocumentDate)} [{s.Id}] ({readings.Count} reading(s) reviewed).");
                resp.Data.Add(Point(best, s, null));
                verified.AppendLine($"{label} {q.Extreme}: {best.Display} on {F(best.Doc.DocumentDate)} [{s.Id}]");
                continue;
            }
            if (q.WantsLatest && q.From == null) list = readings.Take(2).ToList();

            summary.AppendLine($"{label} for {patient.Name}{(range.Length > 0 ? " " + range : "")}: {readings.Count} recorded reading(s){(list.Count < readings.Count ? $", showing the latest {list.Count}" : "")}.");
            for (var i = 0; i < list.Count; i++)
            {
                var r = list[i]; var s = Src(r.Doc, r.Line);
                var tag = i == 0 ? "Latest" : i == 1 ? "Previous" : "Earlier";
                summary.AppendLine($"- {tag}: {r.Display} on {F(r.Doc.DocumentDate)} ({r.Doc.DocType}) [{s.Id}]");
                resp.Data.Add(Point(r, s, null));
                verified.AppendLine($"{label} {r.Display} on {F(r.Doc.DocumentDate)} ({r.Doc.DocType}) [{s.Id}]");
            }
            var interp = Interpret(param, list);
            if (interp != null) summary.AppendLine($"Interpretation (AI-generated, not a recorded fact): {interp}");
        }

        resp.MissingInformation = missing;
        if (!anyFound) { resp.Status = "NOT_AVAILABLE"; return; }

        resp.Sources = sources.Values.OrderBy(s => int.Parse(s.Id[1..])).ToList();
        resp.Status = missing.Count > 0 ? "PARTIAL" : "SUCCESS";
        resp.Confidence = missing.Count > 0 ? "MEDIUM" : "HIGH";   // exact values copied from records => strong evidence

        var text = summary.ToString().TrimEnd();
        if (missing.Count > 0) text = $"{PartialText}\n{text}\nNot found: {string.Join(" ", missing)}";
        resp.Summary = text;

        var live = await TryLlmAsync(q.Raw, Scope(resp, patient), resp.Sources, cands, verified.ToString(), ct);
        if (live != null) { resp.Summary = missing.Count > 0 ? $"{PartialText}\n{live}\nNot found: {string.Join(" ", missing)}" : live; resp.Engine = "llm"; }
    }

    // =====================================================================================================
    // 5b. general questions: hybrid ranking (BM25 + vector + recency) over authorized chunks
    // =====================================================================================================
    private async Task BuildGeneralAnswer(SearchResponse resp, ParsedQuery q, List<Candidate> cands, Patient? patient,
                                          Dictionary<int, Patient> names, CancellationToken ct)
    {
        var exclude = new List<string>();
        foreach (var p in names.Values) exclude.AddRange(TextAnalysis.Tokenize(p.Name));   // names identify the patient, they are not search terms
        var core = TextAnalysis.CoreTerms(q.SearchText, exclude);
        var ranked = retriever.Rank(cands, core, q.WantsLatest, strict: q.Intent != "SUMMARIZE_RECORDS");
        if (ranked.Count == 0) { resp.Status = "NOT_AVAILABLE"; return; }

        IEnumerable<Candidate> order = q.WantsLatest
            ? ranked.OrderByDescending(c => c.Doc.DocumentDate).ThenByDescending(c => c.Score) : ranked;
        var allowedDocs = q.WantsLatest ? order.Select(c => c.Doc.Id).Distinct().Take(2).ToHashSet() : null;

        var picked = new List<Candidate>();
        var perDoc = new Dictionary<int, int>();
        foreach (var c in order)
        {
            if (allowedDocs != null && !allowedDocs.Contains(c.Doc.Id)) continue;
            perDoc.TryGetValue(c.Doc.Id, out var n);
            if (n >= 2) continue;
            perDoc[c.Doc.Id] = n + 1;
            picked.Add(c);
            if (picked.Count >= 6) break;
        }

        var docs = picked.GroupBy(c => c.Doc.Id)
            .Select(g => (Doc: g.First().Doc, Chunks: g.OrderBy(c => c.Chunk.Index).ToList()))
            .OrderByDescending(x => x.Doc.DocumentDate).ThenByDescending(x => x.Doc.Id).ToList();

        var sb = new StringBuilder();
        var range = RangeText(q);
        var who = patient != null ? $" for {patient.Name}" : "";
        sb.AppendLine($"Found {docs.Count} relevant document(s){who}{(range.Length > 0 ? " " + range : "")}, newest first:");
        var sources = new List<SourceDto>();
        foreach (var (doc, chunks) in docs)
        {
            var excerpt = string.Join("\n", chunks.Select(c => HybridRetriever.BestLines(c.Text, core)));
            var src = MakeSource(doc, sources.Count + 1, names, excerpt);
            src.Section = chunks[0].Chunk.Index + 1;
            sources.Add(src);
            var who2 = patient == null && doc.PatientId != null && names.TryGetValue(doc.PatientId.Value, out var pp) ? $"{pp.Name}: " : "";
            sb.AppendLine($"- {who2}{doc.DocType} ({F(doc.DocumentDate)}): {Shorten(src.RelevantContent, 260)} [{src.Id}]");
        }

        resp.Sources = sources;
        resp.Status = "SUCCESS";
        var top = picked.OrderByDescending(c => c.Score).First();
        resp.Confidence = top.Coverage >= 0.99 && top.Score >= 0.5 ? "HIGH" : (top.Coverage < 1 && docs.Count == 1 ? "LOW" : "MEDIUM");
        resp.Summary = sb.ToString().TrimEnd();

        var live = await TryLlmAsync(q.Raw, Scope(resp, patient), sources, picked, "", ct);
        if (live != null) { resp.Summary = live; resp.Engine = "llm"; }
    }

    // =====================================================================================================
    // helpers
    // =====================================================================================================
    private async Task<SearchResponse> FinishAsync(AccessContext ctx, SearchResponse resp)
    {
        db.AuditLog.Add(new AuditEntry
        {
            UserId = ctx.User.Id, Action = "SEARCH", Query = resp.Query,
            DocumentIds = string.Join(",", resp.Sources.Select(s => s.DocumentId)), Outcome = resp.Status
        });
        await db.SaveChangesAsync();
        // application logs carry metadata only - never the question text or patient data
        log.LogInformation("KB search user={UserId} org={OrgId} status={Status} sources={Sources}",
            ctx.User.Id, ctx.Org.Id, resp.Status, resp.Sources.Count);
        return resp;
    }

    private async Task<string?> TryLlmAsync(string question, string scope, List<SourceDto> sources, List<Candidate> cands,
                                            string verified, CancellationToken ct)
    {
        if (!llm.Enabled || sources.Count == 0) return null;
        try
        {
            var packed = sources.Select(s =>
            {
                var text = cands.Where(c => c.Doc.Id == s.DocumentId).Select(c => c.Text).Distinct().ToList();
                return (s.Id, s, string.Join("\n", text.Count > 0 ? text : new List<string> { s.RelevantContent }));
            }).ToList();
            var answer = await llm.SummariseAsync(question, scope, packed, verified, ct);
            if (string.IsNullOrWhiteSpace(answer)) return null;

            var cited = Regex.Matches(answer, @"\[S(\d+)\]").Select(m => "S" + m.Groups[1].Value).ToList();
            var valid = sources.Select(s => s.Id).ToHashSet();
            if (cited.Count == 0 || cited.Any(c => !valid.Contains(c))) return null;   // ungrounded or invented reference: reject
            return answer;
        }
        catch (Exception ex)
        {
            log.LogWarning(ex, "LLM summarisation failed; using extractive summary");
            return null;
        }
    }

    private static List<Patient> ResolvePatients(string query, int? requestedId, List<Patient> authorized)
    {
        if (requestedId != null)
        {
            var p = authorized.FirstOrDefault(x => x.Id == requestedId);
            return p == null ? new List<Patient>() : new List<Patient> { p };
        }
        var lower = query.ToLowerInvariant();
        var byMrn = authorized.Where(p => Regex.IsMatch(lower, $@"\b{Regex.Escape(p.Mrn)}\b")).ToList();
        if (byMrn.Count > 0) return byMrn;
        var full = authorized.Where(p => lower.Contains(p.Name.ToLowerInvariant())).ToList();
        if (full.Count > 0) return full;
        var qTokens = TextAnalysis.Tokenize(query).ToHashSet();
        return authorized.Where(p => TextAnalysis.Tokenize(p.Name).Any(t => t.Length >= 3 && qTokens.Contains(t))).ToList();
    }

    private static ClarificationOption Option(Patient p) => new()
    {
        PatientId = p.Id, Label = $"{p.Name} - MRN {p.Mrn}, DOB {p.DateOfBirth:yyyy-MM-dd}"
    };

    private static SourceDto MakeSource(KbDocument d, int n, Dictionary<int, Patient> names, string content) => new()
    {
        Id = $"S{n}", DocumentId = d.Id, DocumentType = d.DocType, Title = d.Title, DocumentDate = d.DocumentDate,
        PatientName = d.PatientId != null && names.TryGetValue(d.PatientId.Value, out var p) ? p.Name : null,
        Section = 1, RelevantContent = content, SourceUrl = $"/api/kb/documents/{d.Id}"
    };

    private static DataPointDto Point(Reading r, SourceDto s, string? patient) => new()
    {
        Parameter = ParameterExtractor.Label(r.Parameter), Value = r.Display, Date = r.Doc.DocumentDate,
        SourceId = s.Id, DocumentId = r.Doc.Id, DocumentType = r.Doc.DocType, Patient = patient
    };

    private static string Scope(SearchResponse r, Patient? p) =>
        p != null ? $"patient {p.Name} (MRN {p.Mrn}), organization {r.Organization}" : $"all records the user may access in {r.Organization}";

    private static string F(DateTime d) => d.ToString("yyyy-MM-dd");

    private static string Shorten(string s, int max)
    {
        var flat = Regex.Replace(s.Replace("\r", ""), @"\s*\n\s*", " | ").Trim();
        return flat.Length <= max ? flat : flat[..max].TrimEnd() + "...";
    }

    private static string RangeText(ParsedQuery q)
    {
        if (q.RangeLabel == null) return "";
        var m = Regex.Match(q.RangeLabel, @"LAST_(\d+)_(\w+?)S?$");
        if (!m.Success) return "";
        var n = int.Parse(m.Groups[1].Value);
        var unit = m.Groups[2].Value.ToLowerInvariant();
        return $"in the last {(n == 1 ? "" : n + " ")}{unit}{(n == 1 ? "" : "s")}";
    }

    /// <summary>Rule-based flags used only for "which patients have HIGH ..." lists. Always shown as a rule, not a diagnosis.</summary>
    private static bool? IsHigh(string param, Reading r) => param switch
    {
        "BloodPressure" => r.Num1 >= 140 || (r.Num2 ?? 0) >= 90,
        "Temperature" => r.Display.EndsWith("F") ? r.Num1 >= 100.4 : r.Num1 >= 38,
        "Pulse" => r.Num1 >= 100,
        "HbA1c" => r.Num1 >= 6.5,
        "Glucose" => r.Num1 >= 126,
        _ => null
    };

    private static string FlagRule(string param) => param switch
    {
        "BloodPressure" => "systolic >= 140 or diastolic >= 90 mmHg",
        "Temperature" => ">= 100.4 F / 38 C",
        "Pulse" => ">= 100 bpm",
        "HbA1c" => ">= 6.5 %",
        "Glucose" => ">= 126 mg/dL",
        _ => "no rule"
    };

    private static string? Interpret(string param, List<Reading> newestFirst)
    {
        if (newestFirst.Count < 2) return null;
        var a = newestFirst[0]; var b = newestFirst[1];
        static string Dir(double x, double y) => x > y ? "higher than" : x < y ? "lower than" : "the same as";
        if (param == "BloodPressure")
        {
            var s = Dir(a.Num1, b.Num1); var d = Dir(a.Num2 ?? 0, b.Num2 ?? 0);
            return s == d ? $"the latest reading is {s} the previous reading (systolic and diastolic)."
                          : $"systolic is {s} and diastolic is {d} the previous reading.";
        }
        return $"the latest value is {Dir(a.Num1, b.Num1)} the previous value.";
    }
}
