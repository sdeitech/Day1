namespace Backend.Advisor;

/// <summary>Fills and cost per fill for 2025 and 2026 (same months), split by members with and without diabetes.</summary>
public record Drug(string Code, string Name, string Class, bool Diabetes, double Fills25, double Fills26, double Cost25, double Cost26);
public record Driver(string Code, string Drug, string Class, bool Diabetes, double Cost25, double Cost26, double Change, double PriceEffect, double VolumeEffect, double MixEffect);
public record PatientDrug(string Drug, int Fills25, int Fills26, double Cost25, double Cost26);
public record Patient(string Id, string Label, bool Diabetic, int Age, double Adherence, string Note, List<PatientDrug> Drugs);

public static class PharmacyAgent
{
    public static readonly List<Drug> Drugs = new()
    {
        new("MET", "Metformin", "Oral antidiabetic (generic)", true, 7200, 7650, 9, 9),
        new("SIT", "Sitagliptin", "DPP-4 inhibitor", true, 1500, 1320, 470, 495),
        new("EMP", "Empagliflozin", "SGLT2 inhibitor", true, 1400, 2050, 560, 590),
        new("GLA", "Insulin glargine", "Insulin", true, 1900, 1980, 290, 265),
        new("SEM", "Semaglutide", "GLP-1 agonist", true, 900, 2150, 940, 1015),
        new("ADA", "Adalimumab", "Specialty biologic", false, 210, 225, 5600, 5900),
        new("ATO", "Atorvastatin", "Statin (generic)", false, 9800, 10100, 12, 12),
        new("LIS", "Lisinopril", "Blood pressure (generic)", false, 8200, 8350, 8, 8),
        new("SAL", "Salbutamol", "Inhaler", false, 2600, 2580, 38, 41),
        new("OME", "Omeprazole", "Stomach acid (generic)", false, 4100, 4020, 11, 11)
    };

    public static readonly List<Patient> Patients = new()
    {
        new("PT-1001", "Member A (58)", true, 58, 92, "Started semaglutide in March 2026; adherent.", new() { new("Metformin", 9, 9, 81, 81), new("Semaglutide", 0, 7, 0, 7105), new("Sitagliptin", 9, 2, 4230, 990) }),
        new("PT-1002", "Member B (64)", true, 64, 55, "Gaps between insulin refills.", new() { new("Insulin glargine", 8, 5, 2320, 1325), new("Metformin", 8, 5, 72, 45), new("Empagliflozin", 0, 4, 0, 2360) }),
        new("PT-1003", "Member C (47)", true, 47, 88, "Stable; change is mostly list price.", new() { new("Empagliflozin", 9, 9, 5040, 5310), new("Metformin", 9, 9, 81, 81) }),
        new("PT-2001", "Member D (39)", false, 39, 95, "No diabetes diagnosis.", new() { new("Adalimumab", 9, 9, 50400, 53100) })
    };

    public static Library Library()
    {
        var lib = new Library();
        foreach (var d in Drugs)
        {
            lib.Add(new($"RX25-{d.Code}", "Pharmacy claims warehouse", $"{d.Name} claims, Jan-Sep 2025", "2025-10-15",
                $"{d.Name} ({d.Class}): {d.Fills25} fills at an average allowed cost of {d.Cost25} per fill.", new() { ["fills"] = d.Fills25, ["cost"] = d.Cost25 }));
            lib.Add(new($"RX26-{d.Code}", "Pharmacy claims warehouse", $"{d.Name} claims, Jan-Sep 2026", "2026-10-15",
                $"{d.Name} ({d.Class}): {d.Fills26} fills at an average allowed cost of {d.Cost26} per fill.", new() { ["fills"] = d.Fills26, ["cost"] = d.Cost26 }));
        }
        lib.Add(new("MEM-25", "Enrolment system", "Membership 2025", "2025-10-01", "Average 12000 members, 1080 with a diabetes diagnosis.", new() { ["members"] = 12000, ["diabetic"] = 1080 }));
        lib.Add(new("MEM-26", "Enrolment system", "Membership 2026", "2026-10-01", "Average 12400 members, 1310 with a diabetes diagnosis.", new() { ["members"] = 12400, ["diabetic"] = 1310 }));
        lib.Add(new("PN-SEM", "Manufacturer price notice", "Semaglutide list price increase", "2026-01-05", "Semaglutide list price increases from January 2026.", new()));
        lib.Add(new("FORM-9", "Plan formulary change log", "Prior authorisation removed for GLP-1", "2026-03-01", "From March 2026 prior authorisation was removed for GLP-1 drugs, so semaglutide no longer needs approval before dispensing.", new()));
        lib.Add(new("GUIDE-DM", "Clinical guideline library", "Type 2 diabetes treatment guideline", "2025-12-10",
            "SGLT2 inhibitors and GLP-1 agonists are recommended for people with type 2 diabetes who have heart or kidney risk. Metformin remains first line.", new()));
        lib.Add(new("BIOSIM-ADA", "Formulary pricing file", "Adalimumab biosimilar price", "2026-09-01", "An adalimumab biosimilar is available at a cost of 3100 per fill. Expected adoption 70 percent.", new() { ["cost"] = 3100, ["adoption"] = 70 }));
        lib.Add(new("PA-AUDIT", "Claims audit", "GLP-1 fills without a diabetes diagnosis", "2026-10-20", "310 semaglutide fills in Jan-Sep 2026 had no diabetes diagnosis on record.", new() { ["fills"] = 310 }));
        foreach (var p in Patients)
            lib.Add(new($"PAT-{p.Id[3..]}", "Member medication record (contains personal data)", $"{p.Label} fills", "2026-10-15",
                $"{p.Label}: diabetes {(p.Diabetic ? "yes" : "no")}, adherence {p.Adherence} percent. {p.Note} " + string.Join("; ", p.Drugs.Select(d => $"{d.Drug} {d.Fills25} to {d.Fills26} fills")),
                new() { ["adherence"] = p.Adherence, ["cost25"] = p.Drugs.Sum(d => d.Cost25), ["cost26"] = p.Drugs.Sum(d => d.Cost26) }, OnlyRole: "caremanager"));
        lib.Add(new("WEB-POST", "Social media post (unverified)", "Post about drug pricing", "2026-11-02", "Insurers and pharmacies are secretly doubling every diabetes drug price.", new(), Authorised: false));
        return lib;
    }

    public static (Workspace ws, List<Driver> drivers, Patient? patient) Run(string role, bool diabeticOnly, string? patientId)
    {
        var lib = Library();
        var ws = new Workspace(lib, role);
        var scope = Drugs.Where(d => !diabeticOnly || d.Diabetes).ToList();
        ws.Log("plan", $"Goal: explain the change in pharmacy cost{(diabeticOnly ? " for diabetes drugs" : "")}. Steps: load claims, compute totals, split price from volume, find causes in authorised documents, propose actions, verify claims.");
        ws.Log("load_claims", $"{scope.Count} drugs, the same nine months of 2025 and 2026.", scope.SelectMany(d => new[] { $"RX25-{d.Code}", $"RX26-{d.Code}" }));
        ws.Log("check_authorisation", role == "caremanager" ? "Care manager: member records allowed. Unverified web content excluded." : "Analyst: member records are restricted and not read. Unverified web content excluded.", new[] { "WEB-POST" });

        string Total(string yr) => string.Join(" + ", scope.Select(d => $"[RX{yr}-{d.Code}.fills] * [RX{yr}-{d.Code}.cost]"));
        var t25 = ws.Fig("Cost, Jan-Sep 2025", Total("25"), "USD");
        var t26 = ws.Fig("Cost, Jan-Sep 2026", Total("26"), "USD");
        var diff = ws.Fig("Cost increase", $"[{t26}] - [{t25}]", "USD");
        var pct = ws.Fig("Cost increase percent", $"100 * [{diff}] / [{t25}]", "%");
        var price = ws.Fig("Due to price per fill", string.Join(" + ", scope.Select(d => $"([RX26-{d.Code}.cost] - [RX25-{d.Code}.cost]) * [RX25-{d.Code}.fills]")), "USD");
        var volume = ws.Fig("Due to number of fills", string.Join(" + ", scope.Select(d => $"([RX26-{d.Code}.fills] - [RX25-{d.Code}.fills]) * [RX25-{d.Code}.cost]")), "USD");
        var both = ws.Fig("Price and fills together", $"[{diff}] - [{price}] - [{volume}]", "USD");
        ws.Log("decompose_change", "Increase = price effect + volume effect + combined effect, computed per drug.");

        var drivers = scope.Select(d => new Driver(d.Code, d.Name, d.Class, d.Diabetes, d.Fills25 * d.Cost25, d.Fills26 * d.Cost26, d.Fills26 * d.Cost26 - d.Fills25 * d.Cost25,
            (d.Cost26 - d.Cost25) * d.Fills25, (d.Fills26 - d.Fills25) * d.Cost25, (d.Cost26 - d.Cost25) * (d.Fills26 - d.Fills25))).OrderByDescending(d => d.Change).ToList();
        var allRx = scope.SelectMany(d => new[] { $"RX25-{d.Code}", $"RX26-{d.Code}" }).ToArray();

        ws.Say("What changed", $"Pharmacy cost rose by {{{diff}}} ({{{pct}}}), from {{{t25}}} to {{{t26}}}.");
        ws.Say("Why", $"More fills explain {{{volume}}}, higher price per fill explains {{{price}}}, and both together {{{both}}}.");

        var sem = ws.Fig("Semaglutide cost increase", "[RX26-SEM.fills] * [RX26-SEM.cost] - [RX25-SEM.fills] * [RX25-SEM.cost]", "USD");
        var semShare = ws.Fig("Semaglutide share of the increase", $"100 * [{sem}] / [{diff}]", "%");
        ws.Say("Why", $"The largest driver is semaglutide, adding {{{sem}}}, which is {{{semShare}}} of the increase.", "RX25-SEM", "RX26-SEM");
        ws.Say("Why", "From March 2026 prior authorisation was removed for GLP-1 drugs, so semaglutide no longer needs approval before dispensing.", "FORM-9");
        ws.Say("Why", "Semaglutide list price increases from January 2026.", "PN-SEM");

        var dm = Drugs.Where(d => d.Diabetes).ToList();
        var dmDiff = ws.Fig("Increase from diabetes drugs", string.Join(" + ", dm.Select(d => $"[RX26-{d.Code}.fills] * [RX26-{d.Code}.cost] - [RX25-{d.Code}.fills] * [RX25-{d.Code}.cost]")), "USD");
        var growth = ws.Fig("Growth in members with diabetes", "100 * ([MEM-26.diabetic] - [MEM-25.diabetic]) / [MEM-25.diabetic]", "%");
        var per25 = ws.Fig("Diabetes drug cost per diabetic member 2025", $"({string.Join(" + ", dm.Select(d => $"[RX25-{d.Code}.fills] * [RX25-{d.Code}.cost]"))}) / [MEM-25.diabetic]", "USD");
        var per26 = ws.Fig("Diabetes drug cost per diabetic member 2026", $"({string.Join(" + ", dm.Select(d => $"[RX26-{d.Code}.fills] * [RX26-{d.Code}.cost]"))}) / [MEM-26.diabetic]", "USD");
        ws.Say("Diabetes", $"Diabetes drugs account for {{{dmDiff}}} of the change.");
        ws.Say("Diabetes", $"Members with diabetes grew by {{{growth}}}, and diabetes drug cost per diabetic member went from {{{per25}}} to {{{per26}}}.", "MEM-25", "MEM-26");
        ws.Say("Diabetes", "SGLT2 inhibitors and GLP-1 agonists are recommended for people with type 2 diabetes who have heart or kidney risk.", "GUIDE-DM");
        ws.Log("find_causes", "Matched the largest drivers to the formulary log, price notice, membership and guideline.", new[] { "FORM-9", "PN-SEM", "MEM-25", "MEM-26", "GUIDE-DM" });

        var audit = ws.Fig("Cost of GLP-1 fills with no diabetes diagnosis", "[PA-AUDIT.fills] * [RX26-SEM.cost]", "USD");
        ws.Say("Action", $"Restore prior authorisation for GLP-1 drugs: {{{audit}}} of fills had no diabetes diagnosis on record and should be reviewed.", "PA-AUDIT", "FORM-9");
        if (!diabeticOnly)
        {
            var save = ws.Fig("Possible biosimilar saving", "[RX26-ADA.fills] * ([RX26-ADA.cost] - [BIOSIM-ADA.cost]) * [BIOSIM-ADA.adoption] / 100", "USD");
            ws.Say("Action", $"Move suitable members to the adalimumab biosimilar; at the expected adoption this saves about {{{save}}} over the same period.", "BIOSIM-ADA", "RX26-ADA");
        }
        ws.Say("Action", "Metformin remains first line; SGLT2 inhibitors and GLP-1 agonists are recommended for people with heart or kidney risk.", "GUIDE-DM");

        Patient? patient = null;
        if (!string.IsNullOrEmpty(patientId))
        {
            var found = Patients.FirstOrDefault(p => p.Id == patientId);
            if (found != null && role == "caremanager")
            {
                patient = found; var id = $"PAT-{found.Id[3..]}";
                var c25 = ws.Fig($"{found.Label}: cost 2025", $"[{id}.cost25]", "USD");
                var c26 = ws.Fig($"{found.Label}: cost 2026", $"[{id}.cost26]", "USD");
                var pd = ws.Fig($"{found.Label}: change", $"[{c26}] - [{c25}]", "USD");
                var adh = ws.Fig($"{found.Label}: adherence", $"[{id}.adherence]", "%");
                ws.Say("Member", $"{found.Label} ({(found.Diabetic ? "has diabetes" : "no diabetes")}): cost went from {{{c25}}} to {{{c26}}}, a change of {{{pd}}}; adherence is {{{adh}}}.", id);
                ws.Say("Member", found.Note, id);
                if (found.Adherence < 80) ws.Say("Member", $"{found.Label} has adherence of only {{{adh}}} with gaps between refills, so a care manager follow-up is advised.", id);
                ws.Log("review_member", $"Read the record of {found.Label}.", new[] { id });
            }
            else ws.Log("review_member", "Member record not read: only a care manager may see it.");
        }

        ws.Say("Draft", "Insurers and pharmacies are secretly doubling every diabetes drug price.", "WEB-POST");
        ws.Say("Draft", "All members with diabetes are misusing semaglutide.");
        ws.Say("Draft", "Restoring prior authorisation will cut the diabetes cost by 40 percent next year.", "FORM-9");
        ws.Log("verify_claims", $"{ws.Claims.Count} claims supported, {ws.Rejected.Count} rejected.");
        return (ws, drivers, patient);
    }
}
