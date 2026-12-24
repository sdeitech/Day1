namespace Backend.Advisor;

public record SupplierInput(int Quantity = 100, int CoverYears = 3, int MaxDeliveryDays = 30, double MaxUnitPrice = 80000,
    double CostWeight = 40, double HistoryWeight = 25, double SupportWeight = 20, double DeliveryWeight = 15);

public record VendorRow(string Code, string Vendor, string QuoteId, string? HistoryId, double UnitPrice, double Discount, int Warranty, int FreeSupport, double ExtendedPerYear,
    int DeliveryDays, int Ram, int Ssd, double? TotalCost, double? Score, double? CostScore, double? HistoryScore, double? SupportScore, double? DeliveryScore,
    int? Rank, string Status, List<string> Reasons);

public record Vendor(string Code, string Name, double Price, double Discount, int Warranty, int Free, double Extended, int Delivery, int Ram, int Ssd,
    int ValidDays, int PastOrders, double OnTime, double Defect, double FixHours, int Breaches);

public static class SupplierAgent
{
    static readonly string[] Names =
    {
        "Apex Infotech", "Bluewave Systems", "Crestline Computers", "Deccan Digital", "Evertech Supplies", "Fortis IT World", "Greenfield Tech", "Horizon Peripherals",
        "Indus Compute", "Jupiter Solutions", "Kaveri Electronics", "Lumen IT Traders", "Meridian Devices", "Nimbus Hardware", "Orbit Systems", "Pinnacle Infoserve",
        "Quantum Retail Tech", "Riverstone IT", "Sahyadri Computers", "Trident Techmart", "Unity Infosys Traders", "Vertex Devices", "Westline Systems", "Zenith Compute"
    };

    /// <summary>24 dummy quotations. Fixed seed, so every run sees the same market; a few vendors are shaped to show each rejection rule.</summary>
    public static readonly List<Vendor> Vendors = Build();

    static List<Vendor> Build()
    {
        var r = new Random(2412);
        var list = Names.Select((n, i) => new Vendor($"V{i + 1:00}", n,
            64000 + r.Next(0, 33) * 500, r.Next(2, 11), r.Next(1, 4), r.Next(0, 2), 1500 + r.Next(0, 16) * 100,
            10 + r.Next(0, 21), 16, 512, 20 + r.Next(0, 40),
            r.Next(2, 9), 82 + r.Next(0, 17), Math.Round(0.6 + r.NextDouble() * 3.2, 1), 12 + r.Next(0, 48), r.Next(0, 3))).ToList();
        list[2] = list[2] with { Price = 55000, Discount = 12, Defect = 7.5, FixHours = 96, Breaches = 5, PastOrders = 4, OnTime = 61 };   // cheapest, bad history
        list[6] = list[6] with { Ram = 8, Price = 57000 };                        // spec not met
        list[10] = list[10] with { Delivery = 45 };                              // too slow
        list[13] = list[13] with { ValidDays = -6 };                             // quote expired
        list[17] = list[17] with { Price = 91000, Discount = 3 };                // over budget
        list[20] = list[20] with { PastOrders = 0, OnTime = 0, Defect = 0, FixHours = 0, Breaches = 0 };   // no history
        list[8] = list[8] with { Price = 68000, Discount = 9, Warranty = 3, Free = 1, PastOrders = 7, OnTime = 97, Defect = 0.8, FixHours = 14, Breaches = 0, Delivery = 14 };
        return list;
    }

    public static Library Library()
    {
        var lib = new Library();
        var today = DateTime.Today;
        lib.Add(new("REQ-2026-118", "Purchase requisition (procurement system)", "Laptop requirement", today.AddDays(-12).ToString("yyyy-MM-dd"),
            "IT requires business laptops with minimum 16 GB RAM and 512 GB SSD, on-site warranty of at least 1 year, support cover planned for the full life of the device.",
            new() { ["ram"] = 16, ["ssd"] = 512, ["warranty"] = 1 }));
        lib.Add(new("POL-PROC-7", "Procurement policy", "Supplier evaluation policy", "2026-04-01",
            "Select on total cost of ownership, past performance, support and delivery, not on unit price alone. Reject a supplier whose past defect rate is above 5 percent. Reject expired quotations. A supplier with no past orders gets a neutral history score.",
            new() { ["maxDefect"] = 5, ["neutralHistory"] = 60 }));
        foreach (var v in Vendors)
        {
            lib.Add(new($"Q-{v.Code}", $"Quotation from {v.Name}", $"Quotation {v.Code}", today.AddDays(-7).ToString("yyyy-MM-dd"),
                $"{v.Name} quotes {v.Price} per laptop with {v.Discount} percent discount, {v.Ram} GB RAM, {v.Ssd} GB SSD, {v.Warranty} year warranty, {v.Free} year free support, extended support {v.Extended} per laptop per year, delivery in {v.Delivery} days. Quotation valid until {today.AddDays(v.ValidDays):yyyy-MM-dd}.",
                new() { ["unitPrice"] = v.Price, ["discount"] = v.Discount, ["warranty"] = v.Warranty, ["free"] = v.Free, ["extended"] = v.Extended, ["delivery"] = v.Delivery, ["ram"] = v.Ram, ["ssd"] = v.Ssd, ["validDays"] = v.ValidDays }));
            if (v.PastOrders > 0)
                lib.Add(new($"H-{v.Code}", "Vendor performance history (ERP)", $"Past record of {v.Name}", "2026-11-30",
                    $"{v.Name}: {v.PastOrders} past orders, {v.OnTime} percent delivered on time, {v.Defect} percent defect rate, average support fix time {v.FixHours} hours, {v.Breaches} SLA breaches.",
                    new() { ["orders"] = v.PastOrders, ["onTime"] = v.OnTime, ["defect"] = v.Defect, ["fixHours"] = v.FixHours, ["breaches"] = v.Breaches }));
        }
        lib.Add(new("BRO-V03", "Vendor marketing brochure (unverified)", "Crestline Computers brochure", "2026-12-01",
            "Crestline Computers is the most reliable laptop supplier with 99.9 percent customer satisfaction and zero defects.", new(), Authorised: false));
        return lib;
    }

    public static (Workspace ws, List<VendorRow> rows, VendorRow? selected) Run(SupplierInput p)
    {
        var lib = Library();
        var ws = new Workspace(lib, "buyer");
        ws.Log("plan", $"Goal: choose one supplier for {p.Quantity} laptops. Steps: read requirement and policy, collect quotations, screen out, cost, check history, score, rank, explain, verify claims.");
        ws.Log("read_requirement", "Loaded the requisition and the evaluation policy.", new[] { "REQ-2026-118", "POL-PROC-7" });
        ws.Log("collect_quotes", $"{Vendors.Count} quotations received.", Vendors.Select(v => "Q-" + v.Code));
        ws.Log("check_authorisation", $"{lib.Items.Values.Count(e => !e.Authorised)} document excluded: a vendor brochure is not an authorised source.", new[] { "BRO-V03" });

        var passed = new List<Vendor>(); var knocked = new Dictionary<string, List<string>>();
        foreach (var v in Vendors)
        {
            var why = new List<string>();
            var net = v.Price * (1 - v.Discount / 100);
            if (v.Ram < 16 || v.Ssd < 512) why.Add($"Specification not met: {v.Ram} GB RAM / {v.Ssd} GB SSD (needs 16 / 512) [Q-{v.Code}, REQ-2026-118]");
            if (v.ValidDays < 0) why.Add($"Quotation has expired [Q-{v.Code}, POL-PROC-7]");
            if (v.Delivery > p.MaxDeliveryDays) why.Add($"Delivery {v.Delivery} days is over the {p.MaxDeliveryDays}-day limit [Q-{v.Code}]");
            if (net > p.MaxUnitPrice) why.Add($"Price after discount {Workspace.Format(net, "INR")} is over the {Workspace.Format(p.MaxUnitPrice, "INR")} limit [Q-{v.Code}]");
            if (v.PastOrders > 0 && v.Defect > 5) why.Add($"Past defect rate {v.Defect}% is above the 5% policy limit [H-{v.Code}, POL-PROC-7]");
            if (why.Count > 0) knocked[v.Code] = why; else passed.Add(v);
        }
        ws.Log("apply_screening_rules", $"{passed.Count} suppliers passed, {knocked.Count} rejected by a mandatory rule.");

        // cost of ownership: every figure is a formula over the quotation
        var cost = passed.ToDictionary(v => v.Code, v => ws.Fig($"{v.Name}: total cost for {p.CoverYears} years",
            $"{p.Quantity} * [Q-{v.Code}.unitPrice] * (1 - [Q-{v.Code}.discount] / 100) + {p.Quantity} * [Q-{v.Code}.extended] * max(0, {p.CoverYears} - [Q-{v.Code}.warranty] - [Q-{v.Code}.free])", "INR"));
        ws.Log("compute_total_cost", "Price after discount plus paid extended support for years not covered by warranty or free support.");
        if (passed.Count == 0) { ws.Log("recommend", "No supplier passed the mandatory rules; relax a limit and run again."); return (ws, Rows(new(), knocked, new()), null); }

        var cheapest = passed.Min(v => ws.Value(cost[v.Code]));
        var fastest = passed.Min(v => v.Delivery);
        var weight = p.CostWeight + p.HistoryWeight + p.SupportWeight + p.DeliveryWeight;
        ws.Log("check_past_experience", $"{passed.Count(v => v.PastOrders > 0)} of {passed.Count} have past orders with us; the others get a neutral score.", passed.Where(v => v.PastOrders > 0).Select(v => "H-" + v.Code));

        var scores = new Dictionary<string, (double total, double c, double h, double s, double d, string figure)>();
        foreach (var v in passed)
        {
            var c = 100 * cheapest / ws.Value(cost[v.Code]);
            var h = v.PastOrders == 0 ? 60 : Math.Clamp(v.OnTime - v.Defect * 5 - v.Breaches * 4 - v.FixHours / 6, 0, 100);
            var s = Math.Min(100, (v.Warranty + v.Free) * 100.0 / p.CoverYears);
            var d = 100.0 * fastest / v.Delivery;
            var total = Math.Round((c * p.CostWeight + h * p.HistoryWeight + s * p.SupportWeight + d * p.DeliveryWeight) / weight, 2);
            var fig = ws.Fig($"{v.Name}: weighted score",
                $"({Inv(c)} * {Inv(p.CostWeight)} + {Inv(h)} * {Inv(p.HistoryWeight)} + {Inv(s)} * {Inv(p.SupportWeight)} + {Inv(d)} * {Inv(p.DeliveryWeight)}) / {Inv(weight)}", "points");
            scores[v.Code] = (total, c, h, s, d, fig);
        }
        ws.Log("score_and_rank", $"Weights: cost {p.CostWeight}, history {p.HistoryWeight}, support {p.SupportWeight}, delivery {p.DeliveryWeight}.");

        var rows = Rows(passed, knocked, scores.ToDictionary(k => k.Key, k => (k.Value.total, k.Value.c, k.Value.h, k.Value.s, k.Value.d, ws.Value(cost[k.Key]))));
        var best = rows.First(r => r.Rank == 1);
        var bv = passed.First(v => v.Code == best.Code);
        var q = $"Q-{bv.Code}";

        ws.Say("Recommendation", $"Select {bv.Name}: it has the highest weighted score, {{{scores[bv.Code].figure}}}, with a total cost of {{{cost[bv.Code]}}} for the support period.", q);
        var saving = ws.Fig($"Discount value from {bv.Name}", $"{p.Quantity} * [{q}.unitPrice] * [{q}.discount] / 100", "INR");
        ws.Say("Reason", $"The quoted discount is worth {{{saving}}} on this order.", q);
        var covered = ws.Fig("Years covered at no extra charge", $"[{q}.warranty] + [{q}.free]", "years");
        ws.Say("Support", $"Warranty plus free support covers {{{covered}}} without extra charge; further years cost the quoted extended support rate.", q);
        var ext = ws.Fig("Paid extended support in the total", $"{p.Quantity} * [{q}.extended] * max(0, {p.CoverYears} - [{q}.warranty] - [{q}.free])", "INR");
        ws.Say("Support", $"Paid extended support included in the total is {{{ext}}}.", q);
        if (bv.PastOrders > 0)
        {
            var on = ws.Fig("On-time delivery in past orders", $"[H-{bv.Code}.onTime]", "%");
            var def = ws.Fig("Past defect rate", $"[H-{bv.Code}.defect]", "%");
            ws.Say("Past experience", $"Past orders with us: {{{on}}} delivered on time and a defect rate of {{{def}}}.", $"H-{bv.Code}");
        }
        else ws.Say("Past experience", "A supplier with no past orders gets a neutral history score.", "POL-PROC-7");
        ws.Say("Reason", "Select on total cost of ownership, past performance, support and delivery, not on unit price alone.", "POL-PROC-7");

        var cheapRow = Vendors.OrderBy(v => v.Price * (1 - v.Discount / 100)).First();
        if (cheapRow.Code != bv.Code && knocked.ContainsKey(cheapRow.Code))
        {
            var low = ws.Fig($"{cheapRow.Name}: price per laptop after discount", $"[Q-{cheapRow.Code}.unitPrice] * (1 - [Q-{cheapRow.Code}.discount] / 100)", "INR");
            ws.Say("Why not the cheapest", $"{cheapRow.Name} offers the lowest price, {{{low}}} per laptop, but is rejected because it fails a mandatory rule.", $"Q-{cheapRow.Code}", "POL-PROC-7", "REQ-2026-118");
        }
        var second = rows.FirstOrDefault(r => r.Rank == 2);
        if (second != null)
        {
            var gap = ws.Fig($"Score lead over {second.Vendor}", $"[{scores[bv.Code].figure}] - [{scores[second.Code].figure}]", "points");
            ws.Say("Runner-up", $"{second.Vendor} is second; {bv.Name} leads it by {{{gap}}}.", q, $"Q-{second.Code}");
        }

        // claims a vendor or a hurried writer might add: the checker must refuse them
        ws.Say("Draft", "Crestline Computers is the most reliable supplier with 99.9 percent customer satisfaction.", "BRO-V03");
        ws.Say("Draft", $"{bv.Name} will never deliver a defective laptop.");
        ws.Say("Draft", $"Choosing {bv.Name} saves 2500000 compared with every other supplier.", q);
        ws.Log("verify_claims", $"{ws.Claims.Count} claims supported, {ws.Rejected.Count} rejected.");
        ws.Log("recommend", $"{bv.Name} recommended. A person approves the purchase.", new[] { q });
        return (ws, rows, best);
    }

    static string Inv(double v) => Math.Round(v, 2).ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);

    static List<VendorRow> Rows(List<Vendor> passed, Dictionary<string, List<string>> knocked, Dictionary<string, (double total, double c, double h, double s, double d, double cost)> scores)
    {
        var order = scores.OrderByDescending(k => k.Value.total).ThenBy(k => k.Value.cost).Select(k => k.Key).ToList();
        var bestKey = order.FirstOrDefault();
        return Vendors.Select(v =>
        {
            var history = v.PastOrders > 0 ? $"H-{v.Code}" : null;
            if (!scores.TryGetValue(v.Code, out var s))
                return new VendorRow(v.Code, v.Name, $"Q-{v.Code}", history, v.Price, v.Discount, v.Warranty, v.Free, v.Extended, v.Delivery, v.Ram, v.Ssd, null, null, null, null, null, null, null, "Rejected", knocked.GetValueOrDefault(v.Code) ?? new());
            var rank = order.IndexOf(v.Code) + 1;
            var reasons = new List<string>();
            var best = scores[bestKey!];
            if (rank == 1) reasons.Add("Highest weighted score among suppliers that passed every mandatory rule");
            else
            {
                if (s.cost > best.cost) reasons.Add($"Total cost is {Workspace.Format(s.cost - best.cost, "INR")} higher");
                if (s.h < best.h - 0.5) reasons.Add($"Weaker past performance ({s.h:0} vs {best.h:0})");
                if (s.s < best.s - 0.5) reasons.Add($"Less free cover ({v.Warranty + v.Free} years)");
                if (s.d < best.d - 0.5) reasons.Add($"Slower delivery ({v.Delivery} days)");
                if (reasons.Count == 0) reasons.Add("Lower weighted score");
            }
            return new VendorRow(v.Code, v.Name, $"Q-{v.Code}", history, v.Price, v.Discount, v.Warranty, v.Free, v.Extended, v.Delivery, v.Ram, v.Ssd,
                s.cost, s.total, Math.Round(s.c), Math.Round(s.h), Math.Round(s.s), Math.Round(s.d), rank, rank == 1 ? "Selected" : "Not selected", reasons);
        }).OrderBy(r => r.Rank ?? 999).ThenBy(r => r.Vendor).ToList();
    }
}
