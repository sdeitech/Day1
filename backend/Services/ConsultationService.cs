using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Backend.Models;
using Backend.Services.Llm;
using Microsoft.Extensions.Options;

namespace Backend.Services;

public class ConsultationService(
    AnthropicExtractor anthropic,
    OpenAiExtractor openai,
    IOptions<LlmOptions> options,
    ILogger<ConsultationService> log)
{
    public const string Schema = """
    {"type":"object","properties":{
      "patient_name":{"type":"string"},
      "patient_id":{"type":"string","description":"MRN / patient ID exactly as spoken"},
      "age":{"type":"integer"},
      "sex":{"type":"string","enum":["male","female","other"]},
      "chief_complaint":{"type":"string","description":"main reason for the visit, short phrase"},
      "duration":{"type":"string","description":"how long the complaint has lasted, e.g. '3 days'"},
      "vitals":{"type":"object","properties":{"bp_systolic":{"type":"integer"},"bp_diastolic":{"type":"integer"}}},
      "history":{"type":"array","items":{"type":"string"},"description":"past medical history, allergies, relevant habits"},
      "medications":{"type":"array","items":{"type":"object","properties":{
          "name":{"type":"string"},"dose":{"type":"string","description":"e.g. 500 mg"},
          "frequency":{"type":"string","description":"e.g. twice daily"},
          "action":{"type":"string","enum":["start","continue","stop"]}},
        "required":["name","dose","frequency","action"]}},
      "investigations":{"type":"array","items":{"type":"string"},"description":"tests/imaging ordered or advised"},
      "diagnosis":{"type":"string"},
      "evidence":{"type":"object","additionalProperties":{"type":"string"},"description":"for EVERY field you filled (same key paths as inferred_fields, e.g. patient_name, vitals.bp_systolic, medications[0].dose): the exact verbatim substring of the transcript it came from, copied character for character. For list fields (history, investigations) join several quotes with \" | \"."},
      "inferred_fields":{"type":"array","items":{"type":"string"},"description":"keys of fields whose value was inferred or derived rather than literally stated (e.g. a date computed from a relative phrase, medication action not spoken). Use the same key paths, e.g. sex, follow_up_date, medications[0].action"},
      "follow_up_date":{"type":"string","description":"yyyy-MM-dd"}
    }}
    """;

    public async Task<ExtractResponse> ExtractAsync(string transcript, CancellationToken ct)
    {
        var o = options.Value;
        ConsultationData data;
        string mode;
        string? warning = null;
        var inferred = new List<string>();
        var evidence = new Dictionary<string, List<string>>();

        if (o.UseMockLlm || string.IsNullOrWhiteSpace(o.ApiKey))
        {
            data = ConsultationMockExtractor.Extract(transcript, inferred, evidence);
            mode = "mock";
            if (!o.UseMockLlm) warning = "No API key configured - used the offline rule-based extractor.";
        }
        else if (o.FastMode && Fill(transcript, inferred, evidence, out var rules))
        {
            data = rules;                                   // everything required was found: no need to wait for the LLM
            mode = "rules (instant)";
        }
        else
        {
            IStructuredExtractor ex = o.UsesOpenAiProtocol ? openai : anthropic;
            mode = o.Provider.ToLowerInvariant();
            try
            {
                var json = await ex.ExtractAsync(o.FastMode ? FastExtraction.Prompt(SystemPrompt() + Example) : SystemPrompt() + Example, "Consultation transcript:\n\n" + transcript,
                    "record_consultation", "Record the structured clinical data extracted from the consultation.", o.FastMode ? FastExtraction.Schema(Schema) : Schema, ct);
                data = JsonSerializer.Deserialize<ConsultationData>(json, LenientJson.Options) ?? new();
                if (System.Text.Json.Nodes.JsonNode.Parse(json)?["inferred_fields"] is System.Text.Json.Nodes.JsonArray arr)
                    inferred.AddRange(arr.Select(x => x?.ToString() ?? "").Where(x => x.Length > 0));
                EvidenceParser.Read(json, evidence);
                if (o.FastMode)
                {
                    // the rule results (with their evidence) stay; the LLM only fills the gaps
                    data = FastExtraction.Merge(ConsultationMockExtractor.Extract(transcript), data);
                    mode = "rules + " + mode;
                }
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogError(e, "LLM extraction failed; using mock extractor");
                inferred.Clear(); evidence.Clear();
                data = ConsultationMockExtractor.Extract(transcript, inferred, evidence);
                mode = "mock";
                warning = $"AI extraction failed ({e.Message}); used the offline extractor instead.";
            }
        }
        Normalize(data);
        if (mode != "mock" && mode != "rules (instant)" && (string.IsNullOrWhiteSpace(data.FollowUpDate) || !transcript.Contains(data.FollowUpDate)))
        {
            // date arithmetic is deterministic: never trust a model to turn "in 1 week" into a calendar date
            var ruleDate = ConsultationMockExtractor.Extract(transcript).FollowUpDate;
            if (ruleDate != null) data.FollowUpDate = ruleDate;
            if (!string.IsNullOrWhiteSpace(data.FollowUpDate)) inferred.Add("follow_up_date");
        }
        return new ExtractResponse(data, MissingRequired(data), mode, warning, inferred.Distinct().ToList(), evidence);
    }

    /// <summary>Runs the rules; true when they found every required field. Evidence and inferred flags are kept either way.</summary>
    static bool Fill(string transcript, List<string> inferred, Dictionary<string, List<string>> evidence, out ConsultationData data)
    {
        data = ConsultationMockExtractor.Extract(transcript, inferred, evidence);
        var complete = MissingRequired(data).Count == 0;
        return complete;
    }

    const string Example = """


        WORKED EXAMPLE (different data - do not copy its values):
        Conversation:
        Patient: I am Sunita Verma, ID 88231, 62 years old, female. I have had chest pain for 2 days. I have hypertension and take Amlodipine 5 mg once daily.
        Doctor: BP is 160/100. I suspect angina. Continue Amlodipine 5 mg once daily, start Aspirin 75 mg once daily. Please get an ECG. Come back in 1 week.
        Output:
        {"patient_name":"Sunita Verma","patient_id":"88231","age":62,"sex":"female","chief_complaint":"chest pain","duration":"2 days","vitals":{"bp_systolic":160,"bp_diastolic":100},"history":["hypertension"],"medications":[{"name":"Amlodipine","dose":"5 mg","frequency":"once daily","action":"continue"},{"name":"Aspirin","dose":"75 mg","frequency":"once daily","action":"start"}],"investigations":["ECG"],"diagnosis":"angina","follow_up_date":"2026-12-21","evidence":{"patient_name":"Sunita Verma","patient_id":"88231","age":"62 years old","sex":"female","chief_complaint":"chest pain","duration":"2 days","vitals.bp_systolic":"160/100","vitals.bp_diastolic":"160/100","history":"hypertension","medications[0].name":"Amlodipine","medications[0].dose":"5 mg","medications[0].frequency":"once daily","medications[0].action":"Continue","medications[1].name":"Aspirin","medications[1].dose":"75 mg","medications[1].frequency":"once daily","medications[1].action":"start","investigations":"ECG","diagnosis":"angina","follow_up_date":"in 1 week"},"inferred_fields":["diagnosis","follow_up_date"]}
        Fill in EVERY field that the conversation states, exactly like the example. Omit any field that is not in the conversation - in particular never answer false for a yes/no field (hazardous, insurance_required) unless the conversation actually says so.
        """;

    static string SystemPrompt() => $"""
        You are a clinical scribe. Read a doctor-patient conversation and call record_consultation with the structured data.
        Rules:
        - Extract ONLY what is explicitly stated. Never guess or invent; omit a field (or leave arrays empty) if it was not mentioned.
        - sex must be male, female or other. age is a number of years.
        - medications: one entry per drug. action = "start" for newly prescribed, "continue" for ones the patient already takes and the doctor keeps, "stop" if the doctor discontinues. dose and frequency must be as stated (e.g. "500 mg", "twice daily").
        - history: past conditions, allergies, surgeries, relevant habits. investigations: tests/imaging ordered or advised.
        - follow_up_date must be yyyy-MM-dd. Today is {DateTime.Today:yyyy-MM-dd} ({DateTime.Today:dddd}); resolve relative phrases such as "in two weeks" against it.
        - evidence: for every field you fill, quote the exact words from the transcript that support it (verbatim substring, keep original spelling and casing).
        - inferred_fields: list the key path of every value you derived rather than read literally (computed dates, sex deduced from pronouns, a medication action nobody stated, a tentative diagnosis). Leave out values that were stated outright.
        - diagnosis: the doctor's stated diagnosis/impression.
        """;

    static void Normalize(ConsultationData d)
    {
        d.Sex = d.Sex?.Trim().ToLowerInvariant();
        foreach (var m in d.Medications) m.Action = m.Action?.Trim().ToLowerInvariant() switch
        {
            "start" or "started" or "new" or "prescribe" => "start",
            "stop" or "stopped" or "discontinue" => "stop",
            "continue" or "continued" => "continue",
            var x => x
        };
        d.History = d.History.Where(h => !string.IsNullOrWhiteSpace(h)).Select(h => h.Trim()).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        d.Investigations = d.Investigations.Where(h => !string.IsNullOrWhiteSpace(h)).Select(h => h.Trim()).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
    }

    public static List<string> MissingRequired(ConsultationData d)
    {
        var miss = new List<string>();
        void Need(string key, bool ok) { if (!ok) miss.Add(key); }
        Need("patient_name", !string.IsNullOrWhiteSpace(d.PatientName));
        Need("patient_id", !string.IsNullOrWhiteSpace(d.PatientId));
        Need("age", d.Age is not null);
        Need("sex", !string.IsNullOrWhiteSpace(d.Sex));
        Need("chief_complaint", !string.IsNullOrWhiteSpace(d.ChiefComplaint));
        Need("duration", !string.IsNullOrWhiteSpace(d.Duration));
        for (var i = 0; i < d.Medications.Count; i++)
        {
            var m = d.Medications[i];
            Need($"medications[{i}].name", !string.IsNullOrWhiteSpace(m.Name));
            Need($"medications[{i}].dose", !string.IsNullOrWhiteSpace(m.Dose));
            Need($"medications[{i}].frequency", !string.IsNullOrWhiteSpace(m.Frequency));
        }
        return miss;
    }
}

/// <summary>Offline rule-based extractor so the feature works without an API key.</summary>
public static class ConsultationMockExtractor
{
    static readonly Dictionary<string, int> Numbers = new()
    {
        ["a"] = 1, ["an"] = 1, ["one"] = 1, ["two"] = 2, ["three"] = 3, ["four"] = 4, ["five"] = 5,
        ["six"] = 6, ["seven"] = 7, ["eight"] = 8, ["nine"] = 9, ["ten"] = 10, ["few"] = 3, ["couple"] = 2,
    };

    static readonly string[] Symptoms =
    {
        "chest pain", "shortness of breath", "breathlessness", "sore throat", "runny nose", "stomach pain", "abdominal pain",
        "back pain", "joint pain", "body ache", "burning urination", "fever", "cough", "headache", "migraine", "dizziness",
        "nausea", "vomiting", "diarrhea", "diarrhoea", "fatigue", "weakness", "palpitations", "rash", "itching", "wheezing", "cold",
    };

    static readonly (string Pattern, string Name)[] Tests =
    {
        (@"complete blood count|\bcbc\b", "Complete blood count (CBC)"), (@"chest x-?ray|cxr", "Chest X-ray"), (@"\bx-?ray\b", "X-ray"),
        (@"\becg\b|\bekg\b|electrocardiogram", "ECG"), (@"\becho(?:cardiogram)?\b", "Echocardiogram"), (@"\bmri\b", "MRI"),
        (@"\bct scan\b|\bct\b", "CT scan"), (@"ultrasound|sonography", "Ultrasound"), (@"hba1c|glycated hemoglobin|glycosylated", "HbA1c"),
        (@"fasting (?:blood )?(?:sugar|glucose)", "Fasting blood sugar"), (@"urine (?:test|routine|culture|analysis)|urinalysis", "Urine test"),
        (@"lipid profile|cholesterol test", "Lipid profile"), (@"thyroid (?:profile|function|panel|test)|\btsh\b", "Thyroid profile"),
        (@"liver function|\blft\b", "Liver function test"), (@"kidney function|renal function|\bkft\b|\brft\b|creatinine", "Kidney function test"),
        (@"blood culture", "Blood culture"), (@"sputum", "Sputum test"), (@"\bdengue\b|\bmalaria\b|\btyphoid\b", "Fever panel"),
        (@"blood test|blood work|bloodwork", "Blood test"), (@"endoscopy", "Endoscopy"),
    };

    static readonly (string Pattern, string Label)[] HistoryTerms =
    {
        (@"diabet\w*|type 2|type ii", "Diabetes"), (@"hypertension|high blood pressure|\bbp problem", "Hypertension"), (@"asthma", "Asthma"),
        (@"thyroid (?:problem|disease|disorder)|hypothyroid\w*|hyperthyroid\w*", "Thyroid disorder"), (@"heart (?:disease|attack|problem)|cardiac", "Heart disease"),
        (@"kidney (?:disease|stone|problem)", "Kidney disease"), (@"\bcopd\b", "COPD"), (@"tuberculosis|\btb\b", "Tuberculosis"),
        (@"cholesterol", "High cholesterol"), (@"migraines?", "Migraine"), (@"epilepsy|seizures?", "Epilepsy"),
    };

    public static ConsultationData Extract(string transcript, ICollection<string>? inferredOut = null, IDictionary<string, List<string>>? evidenceOut = null)
    {
        var ev = new Dictionary<string, List<string>>();
        void Ev(string field, string? snippet)
        {
            snippet = snippet?.Trim();
            if (string.IsNullOrEmpty(snippet)) return;
            if (!ev.TryGetValue(field, out var l)) ev[field] = l = new();
            if (!l.Contains(snippet, StringComparer.OrdinalIgnoreCase)) l.Add(snippet);
        }
        var medEv = new Dictionary<string, (string? Name, string? Dose, string? Freq, string? Act)>(StringComparer.OrdinalIgnoreCase);
        var inf = new HashSet<string>();
        var inferredMeds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var d = new ConsultationData();
        var raw = transcript ?? "";

        var lines = raw.Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0).Select(l =>
        {
            var m = Regex.Match(l, @"^(doctor|dr\.?|physician|patient|pt)\s*:\s*(.*)$", RegexOptions.IgnoreCase);
            return m.Success ? (Speaker: m.Groups[1].Value.ToLowerInvariant().StartsWith("p") ? "patient" : "doctor", Text: m.Groups[2].Value) : (Speaker: "", Text: l);
        }).ToList();
        var all = string.Join(" ", lines.Select(l => l.Text));
        var allLower = all.ToLowerInvariant();

        // ---- demographics ----
        var nm = Regex.Match(all, @"(?i:my name is|my name's|patient name(?: is)?|name is|name:|i am|i'm|this is|patient is)\s*:?\s*(?:mr\.?|mrs\.?|ms\.?|miss)?\s*([A-Z][a-zA-Z'\-]+(?:\s+[A-Z][a-zA-Z'\-]+){0,2})");
        if (nm.Success)
        {
            var stop = new HashSet<string> { "I", "Doctor", "Dr", "Patient", "Male", "Female", "Fine", "Good", "Sorry", "Okay", "Ok", "Having", "Here", "Not" };
            var words = nm.Groups[1].Value.Split(' ').TakeWhile(w => !stop.Contains(w)).ToList();
            if (words.Count > 0) { d.PatientName = string.Join(' ', words); Ev("patient_name", d.PatientName); }
        }
        var id = Regex.Match(all, @"(?i:patient\s*id|\bid|\bmrn|uhid|medical record(?: number)?|file (?:no|number))\s*(?:number|no\.?|#)?\s*(?:is|:|-)?\s*([A-Za-z]{0,5}[-]?\d[A-Za-z0-9\-]{2,})");
        if (id.Success) { d.PatientId = id.Groups[1].Value.TrimEnd('-', '.', ',').ToUpperInvariant(); Ev("patient_id", d.PatientId); }

        var age = Regex.Match(allLower, @"\b(\d{1,3})[\s-]*(?:years?[\s-]*old|yrs?\b|y/o|yo\b|years?\b)")
                  is { Success: true } a1 ? a1 : Regex.Match(allLower, @"\b(?:age\s*(?:is|:)?|i'm|i am)\s*(\d{1,3})\b(?!\s*(?:mg|/|%))");
        if (age.Success && int.TryParse(age.Groups[1].Value, out var ageVal) && ageVal is > 0 and < 120) { d.Age = ageVal; Ev("age", age.Value); }

        Match sx;
        if ((sx = Regex.Match(allLower, @"\b(female|woman|girl|lady)\b")).Success) { d.Sex = "female"; Ev("sex", sx.Value); }
        else if ((sx = Regex.Match(allLower, @"\b(male|man|boy|gentleman)\b")).Success) { d.Sex = "male"; Ev("sex", sx.Value); }
        else if ((sx = Regex.Match(allLower, @"\b(she|her)\b")).Success) { d.Sex = "female"; inf.Add("sex"); Ev("sex", sx.Value); }
        else if ((sx = Regex.Match(allLower, @"\b(he|his)\b")).Success) { d.Sex = "male"; inf.Add("sex"); Ev("sex", sx.Value); }

        // ---- complaint & duration ----
        var cc = Regex.Match(all, @"(?i)chief complaint\s*(?:is|:)\s*([^.\n]+)");
        if (cc.Success) { d.ChiefComplaint = Clean(cc.Groups[1].Value); Ev("chief_complaint", cc.Groups[1].Value); }
        else
        {
            var found = Symptoms.Where(s => Regex.IsMatch(allLower, $@"\b{Regex.Escape(s)}\b")).ToList();
            // drop symptoms contained in longer ones, keep at most 4, in order of appearance
            found = found.Where(s => !found.Any(o => o != s && o.Contains(s))).OrderBy(s => allLower.IndexOf(s, StringComparison.Ordinal)).Take(4).ToList();
            if (found.Count > 0) { d.ChiefComplaint = string.Join(", ", found); foreach (var s in found) Ev("chief_complaint", s); }
        }

        var dur = Regex.Match(allLower, @"(?:for|since|past|last|from|over)\s+(?:the\s+)?(?:past\s+|last\s+)?(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|few|couple(?: of)?)\s*(hours?|days?|weeks?|months?|years?)");
        if (dur.Success)
        {
            var n = dur.Groups[1].Value.Replace(" of", "");
            var num = int.TryParse(n, out var v) ? v : Numbers.GetValueOrDefault(n, 1);
            var unit = dur.Groups[2].Value.TrimEnd('s');
            d.Duration = n is "few" ? $"few {unit}s" : $"{num} {unit}{(num == 1 ? "" : "s")}";
            Ev("duration", Regex.Match(dur.Value, @"(?:\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|few|couple(?: of)?)\s*(?:hours?|days?|weeks?|months?|years?)").Value);
        }
        else if (Regex.Match(allLower, @"since\s+(yesterday|last night|this morning|monday|tuesday|wednesday|thursday|friday|saturday|sunday)") is { Success: true } sm)
        { d.Duration = "since " + sm.Groups[1].Value; Ev("duration", sm.Value); }

        // ---- vitals ----
        var bp = Regex.Match(allLower, @"(?:bp|blood pressure)[^0-9]{0,25}(\d{2,3})\s*(?:/|over|by)\s*(\d{2,3})");
        if (!bp.Success) bp = Regex.Match(allLower, @"\b(\d{2,3})\s*(?:/|over)\s*(\d{2,3})\b");
        if (bp.Success)
        {
            var s = int.Parse(bp.Groups[1].Value); var di = int.Parse(bp.Groups[2].Value);
            if (s is >= 60 and <= 260 && di is >= 30 and <= 160) {
                d.Vitals.BpSystolic = s; d.Vitals.BpDiastolic = di;
                var bpText = Regex.Match(bp.Value, @"\d{2,3}\s*(?:/|over|by)\s*\d{2,3}").Value;
                Ev("vitals.bp_systolic", bpText); Ev("vitals.bp_diastolic", bpText);
            }
        }

        // ---- sentence level ----
        var sentences = lines.SelectMany(l => Regex.Split(l.Text, @"(?<=[.?!;])\s+|\s+(?=but |and then )").Select(t => (l.Speaker, Text: t.Trim()))).Where(s => s.Text.Length > 0).ToList();

        // history
        foreach (var (_, text) in sentences)
        {
            var low = text.ToLowerInvariant();
            if (Regex.IsMatch(low, @"\b(do you|have you|any history|any allerg|are you allergic)\b.*\?")) continue; // doctor's questions
            foreach (var (pat, label) in HistoryTerms)
                if (Regex.IsMatch(low, @"(history of|known case of|diagnosed with|suffer(?:ing)? from|i have|i had|i've|i've had|have had|since .* years?|on treatment for|has)[^.]{0,40}\b(" + pat + ")", RegexOptions.IgnoreCase)
                    || Regex.IsMatch(low, @"(" + pat + @")[^.]{0,25}(for|since)\s+\d+\s+years?"))
                { d.History.Add(label); Ev("history", Regex.Match(low, pat).Value); }
            var al = Regex.Match(text, @"allerg(?:ic|y|ies)\s*(?:to|:)?\s+([A-Za-z][A-Za-z ,\-]{2,40}?)(?=[.,;?!]|\s+and\s+(?:i|it|he|she)\b|$)", RegexOptions.IgnoreCase);
            if (al.Success && !Regex.IsMatch(low, @"\b(no|not|any)\b.{0,15}allerg") && !text.EndsWith('?')) { d.History.Add("Allergy: " + al.Groups[1].Value.Trim()); Ev("history", al.Groups[1].Value); }
            if (Regex.IsMatch(low, @"\bi (?:am a |'m a )?(smoke|smoker)\b|\bsmoking\b") && !text.EndsWith('?') && !Regex.IsMatch(low, @"\b(don'?t|do not|never|quit) smok")) { d.History.Add("Smoker"); Ev("history", Regex.Match(low, @"smok\w*").Value); }
            if (Regex.IsMatch(low, @"\b(drink|alcohol)\b") && Regex.IsMatch(low, @"\b(i drink|drinks?|occasionally|daily|regularly)\b") && !text.EndsWith('?') && !Regex.IsMatch(low, @"\b(don'?t|do not|never) drink")) { d.History.Add("Alcohol use"); Ev("history", Regex.Match(low, @"drink\w*|alcohol").Value); }
            var surg = Regex.Match(text, @"(?:had|underwent)\s+(?:a |an )?([A-Za-z ]{3,30}?(?:surgery|operation|replacement|bypass|appendectomy))", RegexOptions.IgnoreCase);
            if (surg.Success) { d.History.Add("Past surgery: " + surg.Groups[1].Value.Trim()); Ev("history", surg.Groups[1].Value); }
        }

        // medications
        var meds = new List<Medication>();
        var skipNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "take", "taking", "start", "stop", "of", "and", "the", "a", "an", "with", "dose", "increase", "to", "at", "for", "mg", "about", "around", "dosage", "tablet", "tablets", "capsule", "syrup", "daily", "is", "on", "continue", "keep" };
        const string DoseUnit = @"\d+(?:\.\d+)?\s?(?:mg|mcg|µg|g|ml|iu|units?)\b";
        foreach (var (speaker, sentenceText) in sentences)
        {
            string? lastVerb = null, lastVerbText = null;
            // one segment per drug: "...Paracetamol 650 mg tid, and Azithromycin 500 mg daily" => 2 segments
            foreach (var text in Regex.Split(sentenceText, @"(?:,|\band\b|\bplus\b|\balso\b)\s+(?=[A-Za-z\-]{3,}\s+" + DoseUnit + @")|,\s*(?:and\s+)?(?=(?:continue|stop|start|keep|discontinue)\b)", RegexOptions.IgnoreCase))
            foreach (Match m in Regex.Matches(text, @"(?<name>[A-Za-z][A-Za-z\-]{2,})\s+(?<dose>\d+(?:\.\d+)?\s?(?:mg|mcg|µg|g|ml|iu|units?))(?<rest>[^.;?!]*)", RegexOptions.IgnoreCase))
            {
                var name = m.Groups["name"].Value;
                if (skipNames.Contains(name)) continue;
                var rest = m.Groups["rest"].Value;
                var fm = Regex.Match(text.Substring(m.Index), @"(once (?:a day|daily|in the (?:morning|evening))|twice (?:a day|daily)|thrice (?:a day|daily)|(?:three|two|four) times (?:a day|daily)|\d times? (?:a|per) day|every \d+ hours|every (?:morning|night|evening|other day)|(?:at|before|after) (?:night|bedtime|breakfast|meals?|dinner|lunch)|(?:in the )?(?:morning|evening) and (?:night|evening)|daily|nightly|weekly|as needed|\bsos\b|\bprn\b|\bbd\b|\btds\b|\bod\b|\bqid\b|\bbid\b)", RegexOptions.IgnoreCase);
                var freq = fm.Success ? NormalizeFreq(fm.Value) : null;

                var low = text.ToLowerInvariant();
                string? verb = Regex.IsMatch(low, @"\b(stop|discontinue|no longer|don'?t take|do not take|hold|quit)\b") ? "stop"
                    : Regex.IsMatch(low, @"\b(continue|keep (?:on )?taking|carry on)\b") ? "continue"
                    : Regex.IsMatch(low, @"\b(start|prescribe|begin|add|put you on|give you)\b") ? "start" : null;
                if (verb != null) lastVerb = verb;
                var patientCue = Regex.IsMatch(low, @"\b(i take|i am taking|i'm taking|i was taking|i'm on|i am on|currently|already|same)\b");
                var action = verb ?? lastVerb ?? (patientCue ? "continue" : "start");
                if (verb == null && lastVerb == null && !patientCue) inferredMeds.Add(Cap(name)); else inferredMeds.Remove(Cap(name));
                var vm = Regex.Match(low, @"\b(stop|discontinue|no longer|don'?t take|do not take|hold|quit|continue|keep (?:on )?taking|carry on|start|prescribe|begin|add|put you on|give you)\b");
                if (vm.Success) lastVerbText = vm.Value;
                // evidence is anchored to THIS mention ("‹...›" marks the part to highlight) so repeated drug names / doses hit the right place
                var nd = text.Substring(m.Index, m.Groups["dose"].Index + m.Groups["dose"].Length - m.Index);
                var nameLen = m.Groups["name"].Length; var doseLen = m.Groups["dose"].Length;
                var nameEv = "‹" + nd[..nameLen] + "›" + nd[nameLen..];
                var doseEv = nd[..^doseLen] + "‹" + nd[^doseLen..] + "›";
                string? freqEv = null;
                if (fm.Success) { var fctx = text.Substring(m.Index, fm.Index + fm.Length); freqEv = fctx[..^fm.Length] + "‹" + fctx[^fm.Length..] + "›"; }
                medEv.TryGetValue(Cap(name), out var prevEv);
                medEv[Cap(name)] = (nameEv, doseEv, freqEv ?? prevEv.Freq, lastVerbText ?? nd);

                var med = new Medication { Name = Cap(name), Dose = Regex.Replace(m.Groups["dose"].Value.ToLowerInvariant(), @"(\d)(mg|mcg|g|ml|iu)", "$1 $2"), Frequency = freq, Action = action };
                var existing = meds.FindIndex(x => x.Name!.Equals(med.Name, StringComparison.OrdinalIgnoreCase));
                if (existing >= 0)
                {
                    var prev = meds[existing];
                    med.Frequency ??= prev.Frequency;
                    // doctor's decision (later / spoken by doctor) wins over what patient reported
                    if (speaker == "patient" && prev.Action != null && med.Action == "continue") med.Action = prev.Action == "start" ? "start" : prev.Action;
                    meds[existing] = med;
                }
                else meds.Add(med);
            }
        }
        d.Medications = meds;

        // investigations (only from doctor's lines when speakers are labelled)
        var hasSpeakers = sentences.Any(s => s.Speaker != "");
        foreach (var (speaker, text) in sentences.Where(s => !hasSpeakers || s.Speaker == "doctor"))
        {
            var low = text.ToLowerInvariant();
            if (Regex.IsMatch(low, @"\b(no need|not needed|don'?t need|already (?:done|had)|got done)\b")) continue;
            foreach (var (pat, label) in Tests)
                if (Regex.IsMatch(low, pat) && !d.Investigations.Contains(label) && !(label == "X-ray" && d.Investigations.Contains("Chest X-ray"))
                    && !(label == "Blood test" && d.Investigations.Any(i => i.Contains("blood", StringComparison.OrdinalIgnoreCase))))
                { d.Investigations.Add(label); Ev("investigations", Regex.Match(low, pat).Value); }
        }

        // diagnosis
        foreach (var (speaker, text) in sentences.Where(s => !hasSpeakers || s.Speaker == "doctor"))
        {
            var dg = Regex.Match(text, @"(?:diagnosis|impression|assessment)\s*(?:is|:|-)\s*([^.;\n]+)|(?:you (?:have|are suffering from|seem to have|probably have)|it(?:'s| is) (?:most likely|likely|probably)|this (?:looks like|is|seems to be|appears to be)|(?:look|looks|looking) like|i suspect|suggests?|consistent with|likely)\s+(?:a |an |some )?([^.;\n]+)", RegexOptions.IgnoreCase);
            if (!dg.Success) continue;
            var val = Clean(dg.Groups[1].Success ? dg.Groups[1].Value : dg.Groups[2].Value);
            val = Regex.Split(val, @",?\s+(?:and (?:i|we|let)|so |but |which |that |let'?s|please|take|start|i(?:'ll| will)|we(?:'ll| will)|for now)\b", RegexOptions.IgnoreCase)[0].Trim();
            if (val.Length >= 3 && val.Length <= 80)
            {
                d.Diagnosis = Cap(val); Ev("diagnosis", val);
                if (dg.Groups[1].Success) { inf.Remove("diagnosis"); break; }
                inf.Add("diagnosis"); // tentative impression ("looks like ...") rather than a stated diagnosis
            }
        }

        // follow up
        foreach (var (_, text) in sentences)
        {
            if (!Regex.IsMatch(text, @"follow[- ]?up|come back|see you|review|visit again|return|check back", RegexOptions.IgnoreCase)) continue;
            var low = text.ToLowerInvariant();
            var today = DateOnly.FromDateTime(DateTime.Today);
            var rel = Regex.Match(low, @"(?:in|after|within)\s+(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten|couple of|few)\s*(days?|weeks?|months?)");
            if (rel.Success)
            {
                var n = rel.Groups[1].Value.Replace(" of", "");
                var num = int.TryParse(n, out var v) ? v : Numbers.GetValueOrDefault(n, 1);
                var u = rel.Groups[2].Value;
                d.FollowUpDate = (u.StartsWith("day") ? today.AddDays(num) : u.StartsWith("week") ? today.AddDays(7 * num) : today.AddMonths(num)).ToString("yyyy-MM-dd");
                inf.Add("follow_up_date"); Ev("follow_up_date", rel.Value);
                break;
            }
            if (low.Contains("next week")) { d.FollowUpDate = today.AddDays(7).ToString("yyyy-MM-dd"); inf.Add("follow_up_date"); Ev("follow_up_date", "next week"); break; }
            if (low.Contains("next month")) { d.FollowUpDate = today.AddMonths(1).ToString("yyyy-MM-dd"); inf.Add("follow_up_date"); Ev("follow_up_date", "next month"); break; }
            if (TextParsing.ParseDate(low) is DateOnly dt)
            {
                d.FollowUpDate = dt.ToString("yyyy-MM-dd"); Ev("follow_up_date", TextParsing.DateToken(low));
                if (!Regex.IsMatch(low, @"\d{4}-\d{2}-\d{2}")) inf.Add("follow_up_date");
                break;
            }
        }

        d.History = d.History.Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        for (var i = 0; i < d.Medications.Count; i++)
            if (inferredMeds.Contains(d.Medications[i].Name ?? "")) inf.Add($"medications[{i}].action");
        for (var i = 0; i < d.Medications.Count; i++)
            if (medEv.TryGetValue(d.Medications[i].Name ?? "", out var me))
            {
                Ev($"medications[{i}].name", me.Name); Ev($"medications[{i}].dose", me.Dose);
                Ev($"medications[{i}].frequency", me.Freq); Ev($"medications[{i}].action", me.Act);
            }
        if (inferredOut != null) foreach (var k in inf) inferredOut.Add(k);
        if (evidenceOut != null) foreach (var kv in ev) evidenceOut[kv.Key] = kv.Value;
        return d;
    }

    static string NormalizeFreq(string f)
    {
        f = f.ToLowerInvariant().Trim();
        return f switch
        {
            "bd" or "bid" => "twice daily", "od" => "once daily", "tds" => "three times daily", "qid" => "four times daily",
            "sos" or "prn" => "as needed",
            _ => f.Replace("a day", "daily").Replace("once daily", "once daily")
        };
    }

    static string Clean(string s) => Regex.Replace(s.Trim().Trim('"', '“', '”'), @"\s+", " ").TrimEnd('.', ',');
    static string Cap(string s) => s.Length == 0 ? s : char.ToUpper(s[0]) + s[1..];
}

/// <summary>Reads the model's "evidence" object (field -> quote) into a dictionary of snippets.</summary>
public static class EvidenceParser
{
    public static void Read(string json, IDictionary<string, List<string>> into)
    {
        if (System.Text.Json.Nodes.JsonNode.Parse(json)?["evidence"] is not System.Text.Json.Nodes.JsonObject obj) return;
        foreach (var (k, v) in obj)
        {
            var quotes = v is System.Text.Json.Nodes.JsonArray a ? a.Select(x => x?.ToString() ?? "") : (v?.ToString() ?? "").Split(" | ");
            var list = quotes.Select(q => q.Trim()).Where(q => q.Length > 0).ToList();
            if (list.Count > 0) into[k] = list;
        }
    }
}
