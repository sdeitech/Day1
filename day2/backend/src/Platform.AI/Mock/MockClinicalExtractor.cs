using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Platform.AI.Mock;

/// <summary>
/// Deterministic, rule-based clinical extractor used only when no real provider is configured.
/// It never fills a field without a matching phrase in the user text. Missing values stay null.
/// </summary>
internal static class MockClinicalExtractor
{
    private static readonly RegexOptions Opt = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;

    private static readonly string[] SymptomKeywords =
    {
        "fever", "cough", "cold", "headache", "chest pain", "abdominal pain", "pain", "nausea",
        "vomiting", "diarrhea", "diarrhoea", "fatigue", "weakness", "breathlessness",
        "shortness of breath", "dizziness", "rash", "sore throat", "back pain", "joint pain",
        "swelling", "bleeding", "constipation", "insomnia", "anxiety", "depression",
        "palpitations", "blurred vision", "weight loss"
    };

    private static readonly HashSet<string> NameStopWords = new(StringComparer.OrdinalIgnoreCase)
    {
        "patient", "history", "diagnosis", "impression", "assessment", "follow", "review",
        "blood", "chest", "fever", "cough", "male", "female", "other", "unknown", "the",
        "a", "an", "his", "her", "their", "this", "that", "with", "and", "no", "not"
    };

    private static readonly (string Term, string Label)[] InvestigationTerms =
    {
        ("complete blood count", "Complete blood count"), ("cbc", "CBC"), ("hba1c", "HbA1c"),
        ("ecg", "ECG"), ("ekg", "ECG"), ("chest x-ray", "Chest X-ray"), ("x-ray", "X-ray"),
        ("xray", "X-ray"), ("mri", "MRI"), ("ct scan", "CT scan"), ("ultrasound", "Ultrasound"),
        ("usg", "Ultrasound"), ("lipid profile", "Lipid profile"), ("lft", "LFT"), ("kft", "KFT"),
        ("tsh", "TSH"), ("creatinine", "Creatinine"), ("urinalysis", "Urinalysis"),
        ("urine test", "Urine test"), ("blood sugar", "Blood sugar"),
        ("fasting glucose", "Fasting glucose"), ("blood culture", "Blood culture")
    };

    public static string Extract(string prompt)
    {
        var text = PromptPayload.ExtractClinical(prompt);
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var envelope = new MockEnvelope();

        envelope.SetData("patient_name", null);
        envelope.SetData("patient_id", null);
        envelope.SetData("age", null);
        envelope.SetData("sex", null);
        envelope.SetData("chief_complaint", null);
        envelope.SetData("duration", null);
        envelope.SetData("vitals", null);
        envelope.SetData("history", new JsonArray());
        envelope.SetData("medications", new JsonArray());
        envelope.SetData("investigations", new JsonArray());
        envelope.SetData("diagnosis", null);
        envelope.SetData("follow_up_date", null);

        envelope.Warn(
            "Mock provider: deterministic rule-based extraction. This is not a real AI model. Every value must be reviewed by a clinician.");

        if (string.IsNullOrWhiteSpace(text))
        {
            return envelope.Build();
        }

        ExtractPatientIdentity(text, envelope);
        ExtractChiefComplaint(text, envelope);
        ExtractDuration(text, envelope);
        ExtractVitals(text, envelope);
        ExtractHistory(text, envelope);
        ExtractMedications(text, envelope);
        ExtractInvestigations(text, envelope);
        ExtractDiagnosis(text, envelope);
        ExtractFollowUp(text, envelope, today);

        return envelope.Build();
    }

    private static void ExtractPatientIdentity(string text, MockEnvelope envelope)
    {
        var nameMatch = Regex.Match(text,
            @"\bpatient(?:'s)?\s*name\s*(?:is|:|-)\s*([A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*){0,4})", Opt);
        if (!nameMatch.Success)
        {
            nameMatch = Regex.Match(text,
                @"\bpatient\s*(?:is|:|-)\s*([A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*){0,4})", Opt);
        }

        if (!nameMatch.Success)
        {
            nameMatch = Regex.Match(text,
                @"(?<!medication\s)(?<!drug\s)(?<!tablet\s)\bname\s*(?:is|:|-)\s*([A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*){0,4})",
                Opt);
        }

        if (nameMatch.Success)
        {
            var name = MockEnvelope.Clean(nameMatch.Groups[1].Value);
            if (name.Length >= 2 && !NameStopWords.Contains(name))
            {
                envelope.Set("patient_name", name, 0.92, nameMatch.Value);
            }
        }

        var idMatch = Regex.Match(text,
            @"\b(?:patient\s*id|mrn|uhid|medical record(?: number| no\.?)?)\s*(?:is|:|-)?\s*([A-Za-z0-9][A-Za-z0-9-]{2,30})",
            Opt);
        if (idMatch.Success)
        {
            envelope.Set("patient_id", idMatch.Groups[1].Value.Trim(), 0.92, idMatch.Value);
        }

        int? age = null;
        string? ageEvidence = null;

        var ageMatch = Regex.Match(text, @"\b(\d{1,3})\s*(?:years?|yrs?|y/o|yo)\b", Opt);
        if (!ageMatch.Success)
        {
            ageMatch = Regex.Match(text, @"\bage\s*(?:is|:|-)?\s*(\d{1,3})\b", Opt);
        }

        if (!ageMatch.Success)
        {
            ageMatch = Regex.Match(text, @"\b(\d{1,3})\s*[- ]?year[- ]?old\b", Opt);
        }

        if (ageMatch.Success && int.TryParse(ageMatch.Groups[1].Value, NumberStyles.Integer,
                CultureInfo.InvariantCulture, out var parsedAge))
        {
            age = parsedAge;
            ageEvidence = ageMatch.Value;
        }

        var sexMatch = Regex.Match(text,
            @"\b(?:sex|gender)\s*(?:is|:|-)?\s*(male|female|other|non[- ]?binary)\b", Opt);
        if (!sexMatch.Success)
        {
            sexMatch = Regex.Match(text, @"\b(male|female|non[- ]?binary|other)\b", Opt);
        }

        if (!sexMatch.Success)
        {
            var combined = Regex.Match(text, @"\b(\d{1,3})\s*([MF])\b", Opt);
            if (combined.Success)
            {
                if (!age.HasValue && int.TryParse(combined.Groups[1].Value, out var combinedAge))
                {
                    age = combinedAge;
                    ageEvidence = combined.Value;
                }

                envelope.Set("sex", combined.Groups[2].Value.Equals("M", StringComparison.OrdinalIgnoreCase)
                        ? "Male"
                        : "Female",
                    0.9, combined.Value);
            }
        }
        else
        {
            var sex = sexMatch.Groups[1].Value.ToLowerInvariant() switch
            {
                "male" => "Male",
                "female" => "Female",
                "other" => "Other",
                _ => "Other"
            };
            envelope.Set("sex", sex, 0.92, sexMatch.Value);
        }

        if (age.HasValue)
        {
            if (age is >= 0 and <= 150)
            {
                envelope.Set("age", age.Value, 0.92, ageEvidence);
            }
            else
            {
                envelope.Conflict("age", "The stated age is outside the plausible range (0-150).");
                envelope.Warn("An implausible age was stated and was not used. Confirm the age.");
            }
        }
    }

    private static void ExtractChiefComplaint(string text, MockEnvelope envelope)
    {
        var match = Regex.Match(text,
            @"(?:chief complaint|c/o|complains? of|presenting with|presented with|suffering from)\s*(?:is|:|-)?\s*([^.;\n]{3,160})",
            Opt);
        if (match.Success)
        {
            var complaint = StripDuration(match.Groups[1].Value);
            if (complaint.Length >= 2)
            {
                envelope.Set("chief_complaint", complaint, 0.9, match.Value);
                return;
            }
        }

        var keywordPattern = string.Join("|", SymptomKeywords.Select(Regex.Escape));
        var sentence = MockEnvelope.MatchSentenceWith(text, $@"\b(?:{keywordPattern})\b");
        if (sentence is null)
        {
            return;
        }

        var candidate = sentence;
        var withIndex = candidate.IndexOf(" with ", StringComparison.OrdinalIgnoreCase);
        if (withIndex >= 0)
        {
            candidate = candidate[(withIndex + 6)..];
        }
        else
        {
            candidate = Regex.Replace(candidate,
                @"^\s*(?:the\s+)?patient\s+(?:is\s+)?(?:a\s+)?(?:man|woman|male|female|boy|girl)?\s*",
                string.Empty, Opt);
            candidate = Regex.Replace(candidate,
                @"^\d{1,3}\s*[- ]?(?:year|yr)[- ]?old\s*", string.Empty, Opt);
            candidate = Regex.Replace(candidate,
                @"^(?:has|have|reports?|presents?|complains? of|with)\s+", string.Empty, Opt);
        }

        candidate = StripDuration(candidate).Trim();
        if (candidate.Length >= 2 && !NameStopWords.Contains(candidate))
        {
            envelope.Set("chief_complaint", candidate, 0.65, sentence.Trim(), "inferred");
        }
    }

    private static void ExtractDuration(string text, MockEnvelope envelope)
    {
        var match = Regex.Match(text,
            @"(?:for|since)\s+(\d+(?:\.\d+)?\s*(?:hours?|days?|weeks?|months?|years?))\b", Opt);
        if (!match.Success)
        {
            match = Regex.Match(text,
                @"\bduration\s*(?:is|:|-)?\s*(\d+(?:\.\d+)?\s*(?:hours?|days?|weeks?|months?|years?))\b",
                Opt);
        }

        if (match.Success)
        {
            envelope.Set("duration", Regex.Replace(match.Groups[1].Value, @"\s+", " ").Trim(), 0.9,
                match.Value);
        }
    }

    private static void ExtractVitals(string text, MockEnvelope envelope)
    {
        var match = Regex.Match(text,
            @"\b(?:bp|blood pressure)\s*(?:is|:|-)?\s*(\d{2,3})\s*/\s*(\d{2,3})\b", Opt);
        if (!match.Success)
        {
            match = Regex.Match(text, @"\b(\d{2,3})\s*(?:/|over)\s*(\d{2,3})\s*(?:mmhg)?\b", Opt);
        }

        if (!match.Success)
        {
            return;
        }

        var systolic = int.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture);
        var diastolic = int.Parse(match.Groups[2].Value, CultureInfo.InvariantCulture);

        if (systolic is >= 40 and <= 300 && diastolic is >= 20 and <= 200 && systolic > diastolic)
        {
            envelope.SetData("vitals", new JsonObject
            {
                ["bp_systolic"] = systolic,
                ["bp_diastolic"] = diastolic
            });
            envelope.SetPath("vitals.bp_systolic", systolic, 0.9, match.Value);
            envelope.SetPath("vitals.bp_diastolic", diastolic, 0.9, match.Value);
        }
        else
        {
            envelope.Conflict("vitals", "The stated blood pressure is outside plausible systolic/diastolic ranges.");
            envelope.Warn("The stated blood pressure was not used because it failed range validation.");
        }
    }

    private static void ExtractHistory(string text, MockEnvelope envelope)
    {
        var history = new JsonArray();
        var index = 0;
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (Match match in Regex.Matches(text,
                     @"(?:history of|past history(?: of)?|pmh|known case of|comorbidities?)\s*(?:is|:|-)?\s*([^.;\n]{2,200})",
                     Opt))
        {
            var body = match.Groups[1].Value;
            if (Regex.IsMatch(body, @"\b(?:no|none|nil|negative)\b", Opt))
            {
                continue;
            }

            foreach (var item in Regex.Split(body, @"\s*[,;]\s*|\s+and\s+"))
            {
                var value = MockEnvelope.Clean(item);
                if (value.Length < 2 || !seen.Add(value))
                {
                    continue;
                }

                history.Add(value);
                envelope.SetPath($"history[{index}]", value, 0.82, match.Value);
                index++;
            }
        }

        if (history.Count > 0)
        {
            envelope.SetData("history", history);
        }
    }

    private static void ExtractMedications(string text, MockEnvelope envelope)
    {
        var meds = new List<Medication>();

        foreach (Match match in Regex.Matches(text,
                     @"(?<verb>start(?:ed|ing)?|continue(?:d|ing)?|stop(?:ped|ping)?|discontinue(?:d)?|prescrib(?:e|ed|ing)|taking|take|took)\s+(?:(?:tab|cap|inj|syp|tablet|capsule|injection|syrup)\.?\s*)?(?<name>[A-Z][A-Za-z0-9-]{2,30})(?<rest>[^.;\n]{0,100})",
                     Opt))
        {
            var name = MockEnvelope.Clean(match.Groups["name"].Value);
            if (name.Length < 3 || NameStopWords.Contains(name))
            {
                continue;
            }

            var verb = match.Groups["verb"].Value.ToLowerInvariant();
            var action = verb.StartsWith("start", StringComparison.Ordinal) ||
                         verb.StartsWith("prescrib", StringComparison.Ordinal) || verb == "take"
                ? "start"
                : verb.StartsWith("stop", StringComparison.Ordinal) ||
                  verb.StartsWith("discontinue", StringComparison.Ordinal)
                    ? "stop"
                    : "continue";

            var rest = match.Groups["rest"].Value;
            meds.Add(new Medication(name, ParseDose(rest), ParseFrequency(rest), action, match.Value));
        }

        foreach (Match match in Regex.Matches(text,
                     @"\b(?:(?:tab|cap|inj|syp|tablet|capsule|injection|syrup)\.?\s*)?(?<name>[A-Z][A-Za-z0-9-]{2,30})\s+(?<dose>\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|units?|iu))(?<rest>[^.;\n]{0,80})",
                     Opt))
        {
            var name = MockEnvelope.Clean(match.Groups["name"].Value);
            if (name.Length < 3 || NameStopWords.Contains(name))
            {
                continue;
            }

            var dose = NormalizeDose(match.Groups["dose"].Value);
            var frequency = ParseFrequency(match.Groups["rest"].Value);
            var existing = meds.FirstOrDefault(m => m.Name.Equals(name, StringComparison.OrdinalIgnoreCase));
            if (existing is not null)
            {
                existing.Dose ??= dose;
                existing.Frequency ??= frequency;
                continue;
            }

            meds.Add(new Medication(name, dose, frequency, null, match.Value));
        }

        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var array = new JsonArray();
        var index = 0;
        foreach (var med in meds)
        {
            var key = $"{med.Name}|{med.Dose}|{med.Frequency}|{med.Action}";
            if (!seen.Add(key))
            {
                continue;
            }

            array.Add(new JsonObject
            {
                ["name"] = med.Name,
                ["dose"] = med.Dose,
                ["frequency"] = med.Frequency,
                ["action"] = med.Action
            });

            envelope.SetPath($"medications[{index}].name", med.Name, 0.85, med.Evidence);
            if (med.Dose is not null)
            {
                envelope.SetPath($"medications[{index}].dose", med.Dose, 0.85, med.Evidence);
            }

            if (med.Frequency is not null)
            {
                envelope.SetPath($"medications[{index}].frequency", med.Frequency, 0.8, med.Evidence);
            }

            if (med.Action is not null)
            {
                envelope.SetPath($"medications[{index}].action", med.Action, 0.8, med.Evidence);
            }

            index++;
        }

        if (array.Count > 0)
        {
            envelope.SetData("medications", array);
        }
    }

    private static void ExtractInvestigations(string text, MockEnvelope envelope)
    {
        var array = new JsonArray();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var (term, label) in InvestigationTerms)
        {
            var match = Regex.Match(text, $@"(?<![A-Za-z]){Regex.Escape(term)}(?![A-Za-z])", Opt);
            if (!match.Success || !seen.Add(label))
            {
                continue;
            }

            var index = array.Count;
            array.Add(label);
            envelope.SetPath($"investigations[{index}]", label, 0.82, match.Value);
        }

        if (array.Count > 0)
        {
            envelope.SetData("investigations", array);
        }
    }

    private static void ExtractDiagnosis(string text, MockEnvelope envelope)
    {
        var match = Regex.Match(text,
            @"(?:diagnosis|diagnosed with|impression|assessment)\s*(?:is|:|-)?\s*([^.;\n]{3,160})", Opt);
        if (!match.Success)
        {
            return;
        }

        var diagnosis = MockEnvelope.Clean(match.Groups[1].Value);
        if (diagnosis.Length < 3 ||
            Regex.IsMatch(diagnosis, @"^(?:unknown|none|nil|no|not|pending|unclear)\b", Opt))
        {
            return;
        }

        envelope.Set("diagnosis", diagnosis, 0.86, match.Value);
        if (Regex.IsMatch(diagnosis, @"\b(?:suspected|probable|possible|rule out)\b", Opt))
        {
            envelope.Warn("The diagnosis text is stated as suspected or provisional. It was not converted to a confirmed diagnosis.");
        }
    }

    private static void ExtractFollowUp(string text, MockEnvelope envelope, DateOnly today)
    {
        var match = Regex.Match(text,
            @"(?:follow[- ]?up|review)\s*(?:on|in|after|date)?\s*(?:is|:|-)?\s*([^.;\n]{2,80})", Opt);
        if (!match.Success || match.Value.Contains('?'))
        {
            return;
        }

        var parsed = DateParser.Parse(match.Groups[1].Value, today);
        if (parsed.Date.HasValue)
        {
            envelope.Set("follow_up_date", parsed.Date.Value.ToString("yyyy-MM-dd"),
                parsed.Inferred ? 0.6 : 0.85, match.Value, parsed.Inferred ? "inferred" : "explicit");
        }
        else
        {
            envelope.Warn("Follow-up text was found but no specific date could be parsed. It remains missing.");
        }

        if (!string.IsNullOrWhiteSpace(parsed.Warning))
        {
            envelope.Warn(parsed.Warning);
        }
    }

    private static string StripDuration(string value)
    {
        var cleaned = Regex.Replace(value,
            @"\s*(?:for|since)\s+\d+(?:\.\d+)?\s*(?:hours?|days?|weeks?|months?|years?)\s*$",
            string.Empty, Opt);
        return MockEnvelope.Clean(cleaned);
    }

    private static string? ParseDose(string value)
    {
        var match = Regex.Match(value, @"\b(\d+(?:\.\d+)?)\s*(mg|mcg|g|ml|units?|iu)\b", Opt);
        return match.Success ? NormalizeDose(match.Value) : null;
    }

    private static string NormalizeDose(string value)
    {
        var match = Regex.Match(value, @"(\d+(?:\.\d+)?)\s*(mg|mcg|g|ml|units?|iu)", Opt);
        return match.Success
            ? $"{match.Groups[1].Value} {match.Groups[2].Value.ToLowerInvariant()}"
            : value.Trim();
    }

    private static string? ParseFrequency(string value)
    {
        var match = Regex.Match(value,
            @"\b(once|twice|thrice|daily|od|bd|tds|qid|\d+\s*times?\s*(?:a|per)\s*day)\b", Opt);
        if (!match.Success)
        {
            return null;
        }

        return match.Groups[1].Value.ToLowerInvariant() switch
        {
            "once" or "daily" or "od" => "once daily",
            "twice" or "bd" => "twice daily",
            "thrice" or "tds" => "three times daily",
            "qid" => "four times daily",
            _ => Regex.Replace(match.Groups[1].Value, @"\s+", " ")
        };
    }

    private sealed class Medication
    {
        public Medication(string name, string? dose, string? frequency, string? action, string evidence)
        {
            Name = name;
            Dose = dose;
            Frequency = frequency;
            Action = action;
            Evidence = evidence;
        }

        public string Name { get; }
        public string? Dose { get; set; }
        public string? Frequency { get; set; }
        public string? Action { get; }
        public string Evidence { get; }
    }
}

internal static class PromptPayload
{
    public static string ExtractClinical(string prompt) =>
        Extract(prompt, "untrusted_clinical_text") ??
        Extract(prompt, "untrusted_booking_text") ?? prompt;

    public static string ExtractLogistics(string prompt) =>
        Extract(prompt, "untrusted_booking_text") ??
        Extract(prompt, "untrusted_clinical_text") ?? prompt;

    private static string? Extract(string prompt, string tag)
    {
        var match = Regex.Match(prompt, $@"<{tag}>(?<body>[\s\S]*?)</{tag}>",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        return match.Success ? match.Groups["body"].Value.Trim() : null;
    }
}
