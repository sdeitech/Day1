using System.Globalization;
using System.Text;

namespace Backend.Rag;

public class DomainConfig
{
    public required string Key { get; init; }
    public required string Name { get; init; }
    public required string Title { get; init; }
    public required string Description { get; init; }
    public required string[] Orgs { get; init; }
    public required string SubjectNoun { get; init; }
    public required string IdPattern { get; init; }
    public required Dictionary<string, string[]> Synonyms { get; init; }
    public required Dictionary<string, string> Labels { get; init; }
    public required string[] SummaryKeys { get; init; }
    public string[] MultiKeys { get; init; } = { "diagnosis", "medication" };
    public required string[] Examples { get; init; }
}

public class DomainData
{
    public required DomainConfig Config { get; init; }
    public required List<RagDoc> Docs { get; init; }
    public required Dictionary<string, List<RagDoc>> BySubject { get; init; }
    public required Dictionary<string, string> SubjectNames { get; init; }
    public required Bm25Index Index { get; init; }
}

/// <summary>
/// In-memory knowledge base for both business domains. ALL DATA IS SYNTHETIC (generated with a fixed seed) -
/// no real patient or archive records. A few "hero" records have hand-written values used by the demo questions.
/// </summary>
public class RagCorpus
{
    public const string NorthClinic = "Tristate Chronic Care – North Clinic";
    public const string Riverside = "Tristate Chronic Care – Riverside Hospital";
    public const string Maritime = "World Archives – Maritime Archive";
    public const string LandReg = "World Archives – Colonial Land Registry";

    public Dictionary<string, DomainData> Domains { get; } = new(StringComparer.OrdinalIgnoreCase);
    public List<RagUser> Users { get; } = new();

    public RagCorpus()
    {
        Domains["HSS"] = BuildHss();
        Domains["ESS"] = BuildEss();
        BuildUsers();
    }

    public DomainData? Get(string domain) => Domains.TryGetValue(domain, out var d) ? d : null;

    // =============================================================== users
    void BuildUsers()
    {
        string[] clinicalAll = { "Medical Summary", "Lab Report", "Behavioral Health Note" };
        string[] essAll = { "Ship Manifest", "Captain's Log", "Insurance Claim File", "Land Deed", "Survey Note", "Sealed Probate Record" };
        Users.AddRange(new[]
        {
            new RagUser { Id = "dr.mehta", Name = "Dr. Priya Mehta", Domain = "HSS", Role = "Physician", Description = "Physician at North Clinic. Full clinical access to North Clinic patients.", Orgs = new[] { NorthClinic }, Clearance = Sensitivity.Restricted, AllowedTypes = clinicalAll },
            new RagUser { Id = "dr.brooks", Name = "Dr. Alan Brooks", Domain = "HSS", Role = "Physician", Description = "Physician at Riverside Hospital. Full clinical access to Riverside patients only.", Orgs = new[] { Riverside }, Clearance = Sensitivity.Restricted, AllowedTypes = clinicalAll },
            new RagUser { Id = "dr.okoye", Name = "Dr. Sam Okoye", Domain = "HSS", Role = "Physician (network)", Description = "Network physician with access to both organisations.", Orgs = new[] { NorthClinic, Riverside }, Clearance = Sensitivity.Restricted, AllowedTypes = clinicalAll },
            new RagUser { Id = "nurse.lee", Name = "Grace Lee, RN", Domain = "HSS", Role = "Nurse (staff)", Description = "Nursing staff at North Clinic. Summaries and labs, no restricted notes.", Orgs = new[] { NorthClinic }, Clearance = Sensitivity.Standard, AllowedTypes = new[] { "Medical Summary", "Lab Report" } },
            new RagUser { Id = "lab.reyes", Name = "Tom Reyes", Domain = "HSS", Role = "Lab technician", Description = "Lab staff in both organisations. Lab reports only.", Orgs = new[] { NorthClinic, Riverside }, Clearance = Sensitivity.Standard, AllowedTypes = new[] { "Lab Report" } },
            new RagUser { Id = "billing.ann", Name = "Ann Carter", Domain = "HSS", Role = "Billing clerk", Description = "Administrative role: no access to clinical documents.", Orgs = new[] { NorthClinic, Riverside }, Clearance = Sensitivity.Public, AllowedTypes = Array.Empty<string>() },

            new RagUser { Id = "senior.vega", Name = "Dr. Lena Vega", Domain = "ESS", Role = "Senior archivist", Description = "Senior archivist, both repositories, including restricted records.", Orgs = new[] { Maritime, LandReg }, Clearance = Sensitivity.Restricted, AllowedTypes = essAll },
            new RagUser { Id = "archivist.noor", Name = "Noor Ali", Domain = "ESS", Role = "Archivist", Description = "Maritime Archive archivist: public + internal records, no restricted files.", Orgs = new[] { Maritime }, Clearance = Sensitivity.Standard, AllowedTypes = essAll },
            new RagUser { Id = "archivist.rao", Name = "Vikram Rao", Domain = "ESS", Role = "Land registry archivist", Description = "Colonial Land Registry archivist: public + internal records of that repository.", Orgs = new[] { LandReg }, Clearance = Sensitivity.Standard, AllowedTypes = essAll },
            new RagUser { Id = "researcher.kim", Name = "Jin Kim", Domain = "ESS", Role = "Visiting researcher", Description = "External researcher: public records only, both repositories.", Orgs = new[] { Maritime, LandReg }, Clearance = Sensitivity.Public, AllowedTypes = essAll },
        });
    }

    // =============================================================== HSS (Tristate Chronic Care chart review)
    record PatientSpec(string Id, string Name, int Age, string Sex, string Org, List<string> Dx, List<string> Meds, DateOnly Visit,
        string? Bp, int? Hr, int? Spo2, double? Weight, double? Temp, List<(DateOnly Date, List<(string Key, double Val)> Values)> Labs, int? Phq9);

    static readonly Dictionary<string, (string Label, string Unit, string Ref, double Lo, double Hi)> LabRef = new()
    {
        ["hba1c"] = ("HbA1c", "%", "4.0-5.6", 4.0, 5.6),
        ["glucose"] = ("Fasting glucose", "mg/dL", "70-99", 70, 99),
        ["creatinine"] = ("Creatinine", "mg/dL", "0.6-1.2", 0.6, 1.2),
        ["egfr"] = ("eGFR", "mL/min/1.73m2", ">=60", 60, double.MaxValue),
        ["ldl"] = ("LDL cholesterol", "mg/dL", "<100", 0, 99.9),
        ["tsh"] = ("TSH", "mIU/L", "0.4-4.0", 0.4, 4.0),
    };

    static string Fmt(double v) => v.ToString("0.#", CultureInfo.InvariantCulture);
    static string D(DateOnly d) => d.ToString("yyyy-MM-dd");

    DomainData BuildHss()
    {
        var rng = new Random(2026);
        string[] first = { "Maria","Robert","Aisha","James","Linda","Michael","Priya","David","Sofia","Daniel","Emma","Omar","Chloe","Ravi","Hannah","Carlos","Mei","Thomas","Fatima","George","Nadia","Samuel","Olivia","Kenji","Elena","Victor","Grace","Ahmed","Isabel","Peter","Lucia","Henry","Zara","Mateo","Ingrid","Hugo","Leila","Oscar","Tara","Felix" };
        string[] last = { "Gonzalez","Chen","Khan","Smith","Patel","Nguyen","Brown","Garcia","Johnson","Kim","Silva","Ali","Martin","Lopez","Wilson","Singh","Moore","Rossi","Taylor","Costa","Anderson","Tanaka","Hughes","Novak","Ibrahim","Fischer","Murphy","Lopes","Walker","Cohen","Reyes","Bennett","Okafor","Larsen","Dubois","Haddad","Kowalski","Mendes","Sharma","Foster" };

        var pool = new List<string>();
        foreach (var f in first) foreach (var l in last) pool.Add($"{f} {l}");
        pool.RemoveAll(n => n is "Maria Gonzalez" or "Robert Chen" or "Aisha Khan");
        pool = pool.OrderBy(_ => rng.Next()).ToList();

        var specs = new List<PatientSpec>
        {
            // hero 1: diabetic + hypertensive, North Clinic, restricted behavioural note
            new("P-100001", "Maria Gonzalez", 58, "F", NorthClinic, new() { "Type 2 diabetes mellitus", "Essential hypertension" },
                new() { "Metformin 1000 mg BID", "Lisinopril 10 mg daily" }, new(2026, 11, 3), "142/88", 78, 96, 82, null,
                new() { (new(2026, 7, 12), new() { ("hba1c", 8.4), ("glucose", 171), ("ldl", 128) }), (new(2026, 10, 20), new() { ("hba1c", 7.8), ("glucose", 162), ("ldl", 112) }) }, 14),
            // hero 2: CKD, Riverside - SpO2 and weight NOT recorded, not diabetic (no HbA1c)
            new("P-100002", "Robert Chen", 67, "M", Riverside, new() { "Chronic kidney disease stage 3", "Essential hypertension" },
                new() { "Amlodipine 5 mg daily", "Sodium bicarbonate 650 mg BID" }, new(2026, 10, 14), "150/92", 74, null, null, null,
                new() { (new(2026, 8, 2), new() { ("creatinine", 1.7), ("egfr", 44) }), (new(2026, 10, 9), new() { ("creatinine", 1.9), ("egfr", 41) }) }, null),
            // hero 3: COPD, North Clinic
            new("P-100003", "Aisha Khan", 71, "F", NorthClinic, new() { "Chronic obstructive pulmonary disease" },
                new() { "Tiotropium 18 mcg daily", "Salbutamol inhaler PRN" }, new(2026, 11, 20), "128/80", 88, 91, 64, 36.8,
                new() { (new(2026, 11, 18), new() { ("ldl", 96) }) }, null),
        };

        string[] dxPool = { "Type 2 diabetes mellitus", "Essential hypertension", "Chronic kidney disease stage 3", "Chronic obstructive pulmonary disease", "Congestive heart failure", "Hypothyroidism" };
        var medFor = new Dictionary<string, string[]>
        {
            ["Type 2 diabetes mellitus"] = new[] { "Metformin 500 mg BID", "Glimepiride 2 mg daily", "Empagliflozin 10 mg daily" },
            ["Essential hypertension"] = new[] { "Lisinopril 10 mg daily", "Amlodipine 5 mg daily", "Losartan 50 mg daily" },
            ["Chronic kidney disease stage 3"] = new[] { "Sodium bicarbonate 650 mg BID" },
            ["Chronic obstructive pulmonary disease"] = new[] { "Tiotropium 18 mcg daily", "Salbutamol inhaler PRN" },
            ["Congestive heart failure"] = new[] { "Furosemide 40 mg daily", "Carvedilol 6.25 mg BID" },
            ["Hypothyroidism"] = new[] { "Levothyroxine 75 mcg daily" },
        };

        for (var i = 4; i <= 1000; i++)
        {
            var dx = dxPool.OrderBy(_ => rng.Next()).Take(rng.Next(1, 3)).ToList();
            var meds = dx.SelectMany(d => medFor[d].OrderBy(_ => rng.Next()).Take(1)).ToList();
            var visit = new DateOnly(2026, 6, 1).AddDays(rng.Next(0, 190));
            var copd = dx.Contains("Chronic obstructive pulmonary disease");
            var labs = new List<(DateOnly, List<(string, double)>)>();
            for (var p = 0; p < 2; p++)
            {
                var vals = new List<(string, double)>();
                if (dx.Contains("Type 2 diabetes mellitus")) { vals.Add(("hba1c", Math.Round(5.5 + rng.NextDouble() * 5, 1))); vals.Add(("glucose", rng.Next(85, 260))); }
                if (dx.Contains("Chronic kidney disease stage 3")) { vals.Add(("creatinine", Math.Round(1.2 + rng.NextDouble() * 1.8, 1))); vals.Add(("egfr", rng.Next(22, 62))); }
                if (dx.Contains("Hypothyroidism")) vals.Add(("tsh", Math.Round(0.6 + rng.NextDouble() * 8, 1)));
                if (rng.Next(100) < 60) vals.Add(("ldl", rng.Next(70, 190)));
                if (vals.Count == 0) vals.Add(("ldl", rng.Next(70, 190)));
                labs.Add((visit.AddDays(-80 + p * 55 + rng.Next(0, 10)), vals));
            }
            specs.Add(new PatientSpec(
                $"P-{100000 + i}", pool[i - 4], rng.Next(34, 88), rng.Next(2) == 0 ? "F" : "M",
                i % 2 == 0 ? NorthClinic : Riverside, dx, meds, visit,
                rng.Next(100) < 92 ? $"{rng.Next(105, 176)}/{rng.Next(64, 106)}" : null,
                rng.Next(100) < 90 ? rng.Next(54, 106) : null,
                rng.Next(100) < 70 ? (copd ? rng.Next(86, 95) : rng.Next(93, 100)) : null,          // ~30% of patients have no SpO2 on file
                rng.Next(100) < 80 ? Math.Round(55 + rng.NextDouble() * 65, 0) : null,
                rng.Next(100) < 25 ? Math.Round(36.2 + rng.NextDouble() * 1.4, 1) : null,
                labs, rng.Next(100) < 12 ? rng.Next(4, 22) : null));
        }

        var docs = new List<RagDoc>();
        foreach (var s in specs) docs.AddRange(BuildPatientDocs(s));

        var cfg = new DomainConfig
        {
            Key = "HSS", Name = "HSS", Title = "Tristate Chronic Care – Chart Review",
            Description = "Physicians and clinical staff search patient lab reports, medical summaries and notes across a multi-organisation chronic-care network.",
            Orgs = new[] { NorthClinic, Riverside }, SubjectNoun = "patient", IdPattern = @"\bP-\d{5,6}\b",
            Synonyms = new()
            {
                ["bp"] = new[] { "blood pressure", "bp", "systolic", "diastolic" },
                ["hr"] = new[] { "heart rate", "pulse" },
                ["spo2"] = new[] { "spo2", "oxygen saturation", "oxygen level", "o2 sat" },
                ["temp"] = new[] { "temperature", "fever" },
                ["weight"] = new[] { "weight" },
                ["hba1c"] = new[] { "hba1c", "a1c", "glycated" },
                ["glucose"] = new[] { "glucose", "blood sugar" },
                ["creatinine"] = new[] { "creatinine" },
                ["egfr"] = new[] { "egfr", "kidney function" },
                ["ldl"] = new[] { "ldl", "cholesterol" },
                ["tsh"] = new[] { "tsh", "thyroid" },
                ["diagnosis"] = new[] { "diagnosis", "diagnoses", "conditions", "condition", "problem list" },
                ["medication"] = new[] { "medication", "medications", "meds", "drugs", "prescription", "prescriptions", "medicines" },
                ["phq9"] = new[] { "phq-9", "phq9", "depression score", "behavioral health", "behavioural health", "mental health" },
            },
            Labels = new()
            {
                ["bp"] = "blood pressure", ["hr"] = "heart rate", ["spo2"] = "SpO2", ["temp"] = "temperature", ["weight"] = "weight",
                ["hba1c"] = "HbA1c", ["glucose"] = "fasting glucose", ["creatinine"] = "creatinine", ["egfr"] = "eGFR", ["ldl"] = "LDL cholesterol",
                ["tsh"] = "TSH", ["diagnosis"] = "diagnoses", ["medication"] = "medications", ["phq9"] = "PHQ-9 score",
            },
            SummaryKeys = new[] { "diagnosis", "medication", "bp", "hr", "spo2", "weight", "hba1c", "glucose", "creatinine", "egfr", "ldl", "tsh", "phq9" },
            Examples = new[]
            {
                "What is the latest blood pressure of Maria Gonzalez?",
                "Summarize patient P-100001",
                "Show the HbA1c trend for Maria Gonzalez",
                "What is the SpO2 of Robert Chen?",
                "What is the PHQ-9 score of Maria Gonzalez?",
                "What is the blood pressure of John Doe?",
            },
        };
        return MakeDomain(cfg, docs);
    }

    static List<RagDoc> BuildPatientDocs(PatientSpec s)
    {
        var docs = new List<RagDoc>();
        var num = s.Id.Replace("-", "");
        var header = $"Patient: {s.Name}   ID: {s.Id}   Age/Sex: {s.Age} {s.Sex}\nOrganization: {s.Org}";

        // ---- medical summary
        var ms = new StringBuilder("MEDICAL SUMMARY\n").Append(header).Append($"\nVisit date: {D(s.Visit)}\n");
        var facts = new List<RagFact>();
        string L1 = $"Diagnoses: {string.Join("; ", s.Dx)}", L2 = $"Current medications: {string.Join("; ", s.Meds)}";
        ms.AppendLine(L1).AppendLine(L2);
        foreach (var d in s.Dx) facts.Add(new("diagnosis", d, null, null, s.Visit, L1));
        foreach (var m in s.Meds) facts.Add(new("medication", m, null, null, s.Visit, L2));
        var vit = new List<string>();
        if (s.Bp != null) vit.Add($"Blood pressure {s.Bp} mmHg");
        if (s.Hr != null) vit.Add($"Heart rate {s.Hr} bpm");
        if (s.Spo2 != null) vit.Add($"SpO2 {s.Spo2} %");
        if (s.Weight != null) vit.Add($"Weight {Fmt(s.Weight.Value)} kg");
        if (s.Temp != null) vit.Add($"Temperature {Fmt(s.Temp.Value)} C");
        if (vit.Count > 0)
        {
            var vl = $"Vitals ({D(s.Visit)}): {string.Join("; ", vit)}";
            ms.AppendLine(vl);
            if (s.Bp != null) facts.Add(new("bp", s.Bp, "mmHg", null, s.Visit, vl));
            if (s.Hr != null) facts.Add(new("hr", s.Hr.ToString()!, "bpm", null, s.Visit, vl));
            if (s.Spo2 != null) facts.Add(new("spo2", s.Spo2.ToString()!, "%", null, s.Visit, vl));
            if (s.Weight != null) facts.Add(new("weight", Fmt(s.Weight.Value), "kg", null, s.Visit, vl));
            if (s.Temp != null) facts.Add(new("temp", Fmt(s.Temp.Value), "C", null, s.Visit, vl));
        }
        else ms.AppendLine("Vitals: not recorded at this visit");
        ms.Append("Plan: Continue current regimen, reinforce diet and exercise counselling, review in 3 months.");
        docs.Add(new RagDoc { Id = $"MS-{num}", Domain = "HSS", Org = s.Org, SubjectId = s.Id, SubjectName = s.Name, Type = "Medical Summary", Date = s.Visit,
            Title = $"Medical Summary — {s.Name} ({s.Id}) — {D(s.Visit)}", Sensitivity = Sensitivity.Standard, Text = ms.ToString(), File = $"MedicalSummary_{s.Id}_{D(s.Visit)}.pdf", Facts = facts });

        // ---- lab reports
        var n = 0;
        foreach (var (date, values) in s.Labs)
        {
            n++;
            var sb = new StringBuilder("LABORATORY REPORT\n").Append(header).Append($"\nCollected: {D(date)}   Reported: {D(date.AddDays(1))}\n");
            var lf = new List<RagFact>();
            foreach (var (key, val) in values)
            {
                var r = LabRef[key];
                var flag = val < r.Lo ? "L" : val > r.Hi ? "H" : null;
                var line = $"{r.Label}: {Fmt(val)} {r.Unit} (ref {r.Ref}){(flag != null ? " " + flag : "")}";
                sb.AppendLine(line);
                lf.Add(new(key, Fmt(val), r.Unit, flag, date, line));
            }
            docs.Add(new RagDoc { Id = $"LAB-{num}-{n}", Domain = "HSS", Org = s.Org, SubjectId = s.Id, SubjectName = s.Name, Type = "Lab Report", Date = date,
                Title = $"Lab Report — {s.Name} ({s.Id}) — {D(date)}", Sensitivity = Sensitivity.Standard, Text = sb.ToString().TrimEnd(), File = $"LabReport_{s.Id}_{D(date)}.pdf", Facts = lf });
        }

        // ---- restricted behavioural-health note
        if (s.Phq9 is int phq)
        {
            var sev = phq >= 20 ? "severe" : phq >= 15 ? "moderately severe" : phq >= 10 ? "moderate" : phq >= 5 ? "mild" : "minimal";
            var bdate = s.Visit.AddDays(-9);
            var line = $"PHQ-9 score: {phq} ({sev})";
            var text = $"BEHAVIORAL HEALTH NOTE (RESTRICTED)\n{header}\nDate: {D(bdate)}\n{line}\nPlan: Supportive counselling, follow-up in 4 weeks.";
            docs.Add(new RagDoc { Id = $"BH-{num}", Domain = "HSS", Org = s.Org, SubjectId = s.Id, SubjectName = s.Name, Type = "Behavioral Health Note", Date = bdate,
                Title = $"Behavioral Health Note — {s.Name} ({s.Id}) — {D(bdate)}", Sensitivity = Sensitivity.Restricted, Text = text, File = $"BehavioralHealth_{s.Id}_{D(bdate)}.pdf",
                Facts = new() { new("phq9", $"{phq} ({sev})", null, null, bdate, line) } });
        }
        return docs;
    }

    // =============================================================== ESS (World Archives)
    DomainData BuildEss()
    {
        var rng = new Random(1893);
        var docs = new List<RagDoc>();
        string F(DateOnly d) => d.ToString("d MMM yyyy", CultureInfo.InvariantCulture);

        void Vessel(string id, string name, string master, string owner, int tonnage, string depPort, DateOnly dep, string arrPort, DateOnly arr, string cargo, int crew, string incidents, string? claimAmount, string? claimCause)
        {
            var num = id.Replace("-", "");
            var hdr = $"Vessel: {name}   Registry ID: {id}\nRepository: {Maritime}";
            var mf = new List<RagFact>();
            string l1 = $"Master: {master}", l2 = $"Owner: {owner}", l3 = $"Tonnage: {tonnage:N0} GRT", l4 = $"Departure: {depPort}, {F(dep)}", l5 = $"Arrival: {arrPort}, {F(arr)}", l6 = $"Cargo: {cargo}";
            mf.Add(new("master", master, null, null, dep, l1)); mf.Add(new("owner", owner, null, null, dep, l2)); mf.Add(new("tonnage", $"{tonnage:N0}", "GRT", null, dep, l3));
            mf.Add(new("departure", $"{depPort}, {F(dep)}", null, null, dep, l4)); mf.Add(new("arrival", $"{arrPort}, {F(arr)}", null, null, arr, l5)); mf.Add(new("cargo", cargo, null, null, dep, l6));
            docs.Add(new RagDoc { Id = $"MAN-{num}", Domain = "ESS", Org = Maritime, SubjectId = id, SubjectName = name, Type = "Ship Manifest", Date = dep, Sensitivity = Sensitivity.Public,
                Title = $"Ship Manifest — {name} — {F(dep)}", Text = $"SHIP MANIFEST\n{hdr}\n{l1}\n{l2}\n{l3}\n{l4}\n{l5}\n{l6}", File = $"Manifest_{id}.pdf", Facts = mf });

            string c1 = $"Crew: {crew} hands", c2 = $"Voyage incidents: {incidents}";
            docs.Add(new RagDoc { Id = $"LOG-{num}", Domain = "ESS", Org = Maritime, SubjectId = id, SubjectName = name, Type = "Captain's Log", Date = arr, Sensitivity = Sensitivity.Standard,
                Title = $"Captain's Log (extract) — {name} — {F(arr)}", Text = $"CAPTAIN'S LOG (EXTRACT)\n{hdr}\n{c1}\n{c2}", File = $"Log_{id}.pdf",
                Facts = new() { new("crew", crew.ToString(), "hands", null, arr, c1), new("incident", incidents, null, null, arr, c2) } });

            if (claimAmount != null)
            {
                string k1 = $"Claim amount: {claimAmount}", k2 = $"Claim cause: {claimCause}";
                docs.Add(new RagDoc { Id = $"INS-{num}", Domain = "ESS", Org = Maritime, SubjectId = id, SubjectName = name, Type = "Insurance Claim File", Date = arr.AddDays(20), Sensitivity = Sensitivity.Restricted,
                    Title = $"Insurance Claim File — {name} — {F(arr.AddDays(20))}", Text = $"INSURANCE CLAIM FILE (RESTRICTED)\n{hdr}\n{k1}\n{k2}", File = $"Claim_{id}.pdf",
                    Facts = new() { new("claim", $"{claimAmount} ({claimCause})", null, null, arr.AddDays(20), k1) } });
            }
        }

        // hero vessels
        Vessel("V-001", "SS Meridian", "Capt. J. Harlow", "Northern Star Shipping Co.", 3200, "Liverpool", new(1893, 3, 12), "Bombay", new(1893, 5, 2),
            "machinery and textiles (1,200 crates)", 34, "Heavy weather off the Cape of Good Hope (14-16 Apr 1893); minor deck damage", "£12,500", "storm damage to cargo hold");
        Vessel("V-002", "RMS Calypso", "Capt. R. Ashby", "Pacific & Orient Lines", 4100, "Southampton", new(1901, 9, 4), "Cape Town", new(1901, 9, 29),
            "mail, passengers and general cargo", 52, "No incidents reported", null, null);

        string[] vn = { "Aurora","Britannia","Cassiopeia","Dunmore","Endeavour","Fortuna","Gladiator","Halcyon","Intrepid","Juno","Kestrel","Leander","Mariner","Neptune","Orion","Pegasus","Quest","Resolute","Sovereign","Triton","Unity","Valiant","Wanderer","Zephyr","Albatross","Bellerophon","Clarion","Daring","Eclipse","Falcon" };
        var routes = new[] { ("Liverpool", "Bombay"), ("Southampton", "Cape Town"), ("London", "Calcutta"), ("Glasgow", "Madras"), ("Bristol", "Colombo"), ("Hull", "Singapore"), ("Liverpool", "Hong Kong") };
        string[] masters = { "Capt. A. Whitmore", "Capt. H. Brandt", "Capt. T. O'Neill", "Capt. S. Mackenzie", "Capt. E. Laurent", "Capt. P. Dunham", "Capt. W. Fairbairn" };
        string[] owners = { "Albion Maritime Co.", "Eastern Trade Steamship Co.", "Crown Line", "Harbour & Co.", "Meridian Freight Ltd." };
        string[] cargos = { "cotton bales", "tea chests", "coal", "jute bales", "steel rails", "grain sacks", "spices and indigo", "textiles and machinery" };
        string[] incidents = { "No incidents reported", "Minor engine trouble, repaired at sea", "Fog delay of two days in the Channel", "Cargo shift during a gale; no loss of life", "Quarantine hold at port of arrival" };
        var idx = 3;
        foreach (var prefix in new[] { "SS", "RMS" })
            foreach (var n in vn)
            {
                if (idx > 62) break;
                var (dp, ap) = routes[rng.Next(routes.Length)];
                var dep = new DateOnly(rng.Next(1865, 1916), rng.Next(1, 13), rng.Next(1, 28));
                var arr = dep.AddDays(rng.Next(24, 70));
                var hasClaim = rng.Next(100) < 35;
                Vessel($"V-{idx:000}", $"{prefix} {n}", masters[rng.Next(masters.Length)], owners[rng.Next(owners.Length)], rng.Next(900, 6500), dp, dep, ap, arr,
                    $"{cargos[rng.Next(cargos.Length)]} ({rng.Next(200, 2500):N0} units)", rng.Next(18, 70), incidents[rng.Next(incidents.Length)],
                    hasClaim ? $"£{rng.Next(2, 40) * 500:N0}" : null, hasClaim ? "weather damage" : null);
                idx++;
            }

        // ---- land registry
        void Parcel(string id, string locality, string grantor, string grantee, double acres, string price, DateOnly reg, string surveyor, string boundary, string? probate)
        {
            var num = id.Replace("-", "");
            var name = $"Parcel {id} ({locality})";
            var hdr = $"Parcel: {id}   Locality: {locality}\nRepository: {LandReg}";
            string a = $"Grantor: {grantor}", b = $"Grantee: {grantee}", c = $"Area: {acres:0.0} acres", d = $"Sale price: {price}", e = $"Date registered: {F(reg)}";
            docs.Add(new RagDoc { Id = $"DEED-{num}", Domain = "ESS", Org = LandReg, SubjectId = id, SubjectName = name, Type = "Land Deed", Date = reg, Sensitivity = Sensitivity.Public,
                Title = $"Land Deed — {name} — {F(reg)}", Text = $"LAND DEED\n{hdr}\n{a}\n{b}\n{c}\n{d}\n{e}", File = $"Deed_{id}.pdf",
                Facts = new() { new("grantor", grantor, null, null, reg, a), new("grantee", grantee, null, null, reg, b), new("area", $"{acres:0.0}", "acres", null, reg, c), new("price", price, null, null, reg, d), new("registered", F(reg), null, null, reg, e) } });
            string s1 = $"Surveyor: {surveyor}", s2 = $"Boundary note: {boundary}";
            docs.Add(new RagDoc { Id = $"SURV-{num}", Domain = "ESS", Org = LandReg, SubjectId = id, SubjectName = name, Type = "Survey Note", Date = reg.AddDays(-30), Sensitivity = Sensitivity.Standard,
                Title = $"Survey Note — {name} — {F(reg.AddDays(-30))}", Text = $"SURVEY NOTE\n{hdr}\n{s1}\n{s2}", File = $"Survey_{id}.pdf",
                Facts = new() { new("surveyor", surveyor, null, null, reg.AddDays(-30), s1), new("boundary", boundary, null, null, reg.AddDays(-30), s2) } });
            if (probate != null)
            {
                var p = $"Probate status: {probate}";
                docs.Add(new RagDoc { Id = $"PROB-{num}", Domain = "ESS", Org = LandReg, SubjectId = id, SubjectName = name, Type = "Sealed Probate Record", Date = reg.AddYears(8), Sensitivity = Sensitivity.Restricted,
                    Title = $"Sealed Probate Record — {name}", Text = $"SEALED PROBATE RECORD (RESTRICTED)\n{hdr}\n{p}", File = $"Probate_{id}.pdf", Facts = new() { new("probate", probate, null, null, reg.AddYears(8), p) } });
            }
        }

        Parcel("L-001", "Malabar Hill", "R. Fernandes", "H. Desai", 2.4, "Rs 18,000", new(1887, 6, 14), "J. Whitcombe", "Eastern boundary follows the stone wall along Ridge Road", "Sealed until 2045 (donor restriction)");
        string[] localities = { "Colaba", "Fort", "Bandra", "Dadar", "Worli", "Byculla", "Mahim", "Parel", "Juhu", "Chembur", "Sion", "Girgaon" };
        string[] people = { "A. Menon", "B. Kapoor", "C. D'Souza", "D. Shah", "E. Iyer", "F. Joshi", "G. Pereira", "H. Nair", "I. Gupta", "K. Rao", "M. Banerjee", "S. Khan" };
        for (var p = 2; p <= 60; p++)
            Parcel($"L-{p:000}", localities[rng.Next(localities.Length)], people[rng.Next(people.Length)], people[rng.Next(people.Length)], Math.Round(0.5 + rng.NextDouble() * 9, 1),
                $"Rs {rng.Next(3, 60) * 1000:N0}", new DateOnly(rng.Next(1860, 1920), rng.Next(1, 13), rng.Next(1, 28)), $"J. {masters[rng.Next(masters.Length)].Split(' ').Last()}",
                "Boundary marked by iron posts on all four corners", rng.Next(100) < 30 ? $"Sealed until {rng.Next(2030, 2070)}" : null);

        var cfg = new DomainConfig
        {
            Key = "ESS", Name = "ESS", Title = "World Archives – Records Search",
            Description = "Archivists and researchers search shipping and land-registry records held in two repositories, with public, internal and restricted collections.",
            Orgs = new[] { Maritime, LandReg }, SubjectNoun = "record", IdPattern = @"\b[VL]-\d{3}\b",
            Synonyms = new()
            {
                ["master"] = new[] { "master", "captain", "commander" },
                ["owner"] = new[] { "owner", "owned", "shipping company" },
                ["tonnage"] = new[] { "tonnage", "grt", "size" },
                ["departure"] = new[] { "departure", "depart", "departed", "departs", "sail", "sailed", "left", "leave", "set sail" },
                ["arrival"] = new[] { "arrival", "arrive", "arrived", "arrives", "reached", "docked" },
                ["cargo"] = new[] { "cargo", "goods", "carried", "freight" },
                ["crew"] = new[] { "crew" },
                ["incident"] = new[] { "incident", "incidents", "storm", "weather", "accident", "voyage events" },
                ["claim"] = new[] { "insurance", "claim" },
                ["grantor"] = new[] { "grantor", "seller", "sold by" },
                ["grantee"] = new[] { "grantee", "buyer", "purchaser", "bought by" },
                ["area"] = new[] { "area", "acres", "acreage" },
                ["price"] = new[] { "price", "cost", "consideration", "sold for" },
                ["registered"] = new[] { "registered", "registration date" },
                ["surveyor"] = new[] { "surveyor", "surveyed" },
                ["boundary"] = new[] { "boundary", "boundaries" },
                ["probate"] = new[] { "probate", "sealed" },
            },
            Labels = new()
            {
                ["master"] = "master (captain)", ["owner"] = "owner", ["tonnage"] = "tonnage", ["departure"] = "departure", ["arrival"] = "arrival", ["cargo"] = "cargo", ["crew"] = "crew size",
                ["incident"] = "voyage incidents", ["claim"] = "insurance claim", ["grantor"] = "grantor", ["grantee"] = "grantee", ["area"] = "area", ["price"] = "sale price",
                ["registered"] = "registration date", ["surveyor"] = "surveyor", ["boundary"] = "boundary note", ["probate"] = "probate status",
            },
            SummaryKeys = new[] { "master", "owner", "tonnage", "departure", "arrival", "cargo", "crew", "incident", "claim", "grantor", "grantee", "area", "price", "registered", "surveyor", "boundary", "probate" },
            MultiKeys = Array.Empty<string>(),
            Examples = new[]
            {
                "When did SS Meridian arrive in Bombay and what cargo did it carry?",
                "Summarize the voyage of SS Meridian",
                "What was the insurance claim for SS Meridian?",
                "Who was the captain of RMS Calypso?",
                "What was the insurance claim for RMS Calypso?",
                "What is the probate status of parcel L-001?",
            },
        };
        return MakeDomain(cfg, docs);
    }

    static DomainData MakeDomain(DomainConfig cfg, List<RagDoc> docs) => new()
    {
        Config = cfg,
        Docs = docs,
        BySubject = docs.GroupBy(d => d.SubjectId).ToDictionary(g => g.Key, g => g.ToList()),
        SubjectNames = docs.GroupBy(d => d.SubjectId).ToDictionary(g => g.Key, g => g.First().SubjectName),
        Index = new Bm25Index(docs),
    };
}
