namespace Backend.Flms;

/// <summary>
/// SYNTHETIC portfolio data for the three tenants. Each project has milestones, activities, planned dates, an approved budget,
/// weekly progress and cost history, risks, and the PM's own manual forecast. The "true" speed and cost efficiency of every project
/// drifts over time (hidden from the agent), so a forecast has to read the trend, not just the latest number.
/// </summary>
public static class FlmsSeed
{
    /// <summary>The data date of the demo ("today" in the portfolio).</summary>
    public static readonly DateOnly AsOf = new(2026, 12, 18);

    record Spec(string Code, string Name, string Bu, string Pm, DateOnly Start, int Months, double Budget, double Spi0, double Spi1, double Cpi0, double Cpi1, double PmBias, bool Closed = false);

    static List<Spec> Specs(string tenant) => tenant switch
    {
        "northwind" => new()
        {
            new("NW-101", "Orion Highway Upgrade", "Roads", "Priya Nair", new(2026, 1, 12), 14, 12_000_000, 0.92, 0.80, 0.94, 0.82, 0.25),
            new("NW-102", "Harbour Bridge Retrofit", "Bridges", "Dev Malhotra", new(2026, 3, 2), 12, 8_500_000, 1.00, 0.99, 1.00, 1.02, 0.5),
            new("NW-103", "Metro Water Mains Phase 2", "Utilities", "Priya Nair", new(2026, 2, 9), 11, 5_200_000, 0.97, 0.91, 0.98, 0.94, 0.4),
            new("NW-104", "Ring Road Lighting", "Roads", "Meera Joshi", new(2026, 5, 4), 9, 2_400_000, 1.02, 1.01, 0.99, 0.98, 0.5),
            new("NW-105", "Canal Bridge Bearings", "Bridges", "Karan Mehta", new(2026, 6, 1), 10, 3_100_000, 0.88, 0.82, 1.00, 1.00, 0.3),
            new("NW-106", "Substation Cabling", "Utilities", "Meera Joshi", new(2026, 1, 26), 13, 6_800_000, 1.00, 1.00, 0.90, 0.85, 0.3),
            new("NW-001", "Eastern Bypass Resurfacing", "Roads", "Priya Nair", new(2025, 1, 6), 8, 4_000_000, 0.95, 0.85, 0.97, 0.88, 0.3, true),
            new("NW-002", "River Footbridge", "Bridges", "Dev Malhotra", new(2025, 2, 3), 7, 1_800_000, 1.00, 0.96, 0.98, 0.95, 0.4, true),
            new("NW-003", "Storm Drain Renewal", "Utilities", "Karan Mehta", new(2025, 3, 3), 9, 3_300_000, 0.90, 0.80, 0.95, 0.85, 0.3, true),
            new("NW-004", "Junction Signals Upgrade", "Roads", "Meera Joshi", new(2025, 1, 20), 6, 1_500_000, 1.00, 1.00, 1.00, 1.04, 0.5, true),
        },
        "contoso" => new()
        {
            new("CT-201", "Orion Solar Park", "Solar", "Ravi Kulkarni", new(2026, 2, 2), 12, 14_000_000, 0.95, 0.88, 0.97, 0.90, 0.3),
            new("CT-202", "Mesa Wind Farm", "Wind", "Sofia Reyes", new(2026, 1, 12), 15, 22_000_000, 0.90, 0.84, 0.95, 0.88, 0.3),
            new("CT-203", "North Grid Interconnect", "Grid", "Liam Chen", new(2026, 4, 6), 10, 9_500_000, 1.00, 1.00, 1.00, 1.00, 0.5),
            new("CT-204", "Rooftop Solar Programme", "Solar", "Ravi Kulkarni", new(2026, 6, 15), 8, 4_200_000, 1.03, 1.04, 0.96, 0.95, 0.5),
            new("CT-205", "Turbine Blade Depot", "Wind", "Liam Chen", new(2026, 3, 2), 9, 3_800_000, 0.86, 0.80, 0.92, 0.90, 0.3),
            new("CT-206", "Battery Storage Hub", "Grid", "Sofia Reyes", new(2026, 5, 4), 11, 11_000_000, 0.98, 0.95, 1.00, 1.02, 0.4),
            new("CT-001", "Valley Solar Phase 1", "Solar", "Ravi Kulkarni", new(2025, 1, 13), 9, 6_000_000, 0.95, 0.88, 0.96, 0.90, 0.3, true),
            new("CT-002", "Ridge Wind Mast Survey", "Wind", "Sofia Reyes", new(2025, 2, 10), 6, 1_900_000, 1.00, 0.97, 1.00, 0.96, 0.4, true),
            new("CT-003", "South Substation Upgrade", "Grid", "Liam Chen", new(2025, 3, 10), 8, 5_200_000, 0.92, 0.82, 0.94, 0.86, 0.3, true),
            new("CT-004", "Canal Hydro Retrofit", "Grid", "Sofia Reyes", new(2025, 1, 27), 7, 2_700_000, 1.00, 1.00, 0.99, 1.03, 0.5, true),
        },
        _ => new()
        {
            new("FB-301", "Metro Fibre Rollout", "Fiber", "Nina Petrov", new(2026, 1, 19), 14, 16_000_000, 0.93, 0.85, 0.95, 0.90, 0.3),
            new("FB-302", "5G Tower Refresh", "Mobile", "Jack Moreau", new(2026, 2, 23), 10, 7_200_000, 1.00, 0.98, 0.94, 0.90, 0.4),
            new("FB-303", "Edge Data Centre Alpha", "Data Centres", "Aiko Tanaka", new(2026, 3, 16), 12, 18_500_000, 0.96, 0.90, 1.00, 1.05, 0.4),
            new("FB-304", "Rural Broadband Phase 1", "Fiber", "Nina Petrov", new(2026, 5, 11), 9, 5_600_000, 0.90, 0.78, 0.92, 0.86, 0.3),
            new("FB-305", "Core Network Upgrade", "Mobile", "Aiko Tanaka", new(2026, 4, 13), 10, 6_400_000, 1.00, 1.01, 1.00, 1.00, 0.5),
            new("FB-306", "Backup Site Migration", "Data Centres", "Jack Moreau", new(2026, 6, 8), 8, 3_900_000, 1.02, 1.00, 0.97, 0.96, 0.5),
            new("FB-001", "City Ring Fibre", "Fiber", "Nina Petrov", new(2025, 1, 20), 9, 7_000_000, 0.94, 0.86, 0.96, 0.90, 0.3, true),
            new("FB-002", "Tower Lease Migration", "Mobile", "Jack Moreau", new(2025, 2, 17), 6, 2_100_000, 1.00, 0.98, 1.00, 0.97, 0.4, true),
            new("FB-003", "Rack Power Upgrade", "Data Centres", "Aiko Tanaka", new(2025, 3, 17), 8, 4_600_000, 0.90, 0.80, 0.93, 0.85, 0.3, true),
            new("FB-004", "Subscriber Portal Backend", "Mobile", "Jack Moreau", new(2025, 2, 3), 7, 2_300_000, 1.00, 1.00, 1.00, 1.05, 0.5, true),
        },
    };

    static readonly string[][] ActivityNames =
    {
        new[] { "Site survey", "Detailed design", "Permits and approvals" },
        new[] { "Vendor selection", "Materials order", "Delivery to site" },
        new[] { "Foundation works", "Main structure", "Systems installation" },
        new[] { "Testing", "Handover" },
    };
    static readonly string[] MilestoneNames = { "Design and permits", "Procurement", "Build", "Commissioning" };
    static readonly double[] TimeWeight = { 0.15, 0.20, 0.50, 0.15 };
    static readonly double[] CostWeight = { 0.08, 0.30, 0.52, 0.10 };

    static readonly (string Title, double P, int Days, double CostPct)[] RiskLibrary =
    {
        ("Supplier delivery delay", 0.40, 14, 0.010), ("Permit extension", 0.25, 18, 0.004), ("Material price rise", 0.45, 3, 0.025),
        ("Weather disruption", 0.30, 9, 0.006), ("Key resource shortage", 0.25, 12, 0.012), ("Design change request", 0.20, 15, 0.015),
        ("Utility relocation delay", 0.50, 21, 0.014), ("Subcontractor performance", 0.30, 12, 0.010),
    };

    static readonly string[] PmNotes =
    {
        "Lost time will be recovered with extra shifts in Q1", "Savings expected from re-negotiated supplier contract", "On track - no change to plan",
        "Delay is temporary; crew back to full strength next month", "Budget holds; overspend is timing only",
    };

    static double Clamp(double v, double lo, double hi) => Math.Max(lo, Math.Min(hi, v));
    static double Lerp(double a, double b, double t) => a + (b - a) * t;

    sealed class Act { public int Ms; public string Name = ""; public DateOnly S, E; public double Cost; public bool Crit; public double NoiseS, NoiseC, PctMax, AcMax; public DateOnly? Finished; }

    public static void Seed(FlmsDbContext db, string tenant)
    {
        var seedBase = tenant switch { "northwind" => 11, "contoso" => 22, _ => 33 };
        var specs = Specs(tenant);
        for (var si = 0; si < specs.Count; si++) BuildProject(db, specs[si], new Random(seedBase * 1000 + si));
    }

    static void BuildProject(FlmsDbContext db, Spec s, Random rng)
    {
        var plannedEnd = s.Start.AddMonths(s.Months).AddDays(-1);
        var pd = plannedEnd.DayNumber - s.Start.DayNumber + 1;
        var project = new FProject { Code = s.Code, Name = s.Name, BusinessUnit = s.Bu, ProjectManager = s.Pm, PlannedStart = s.Start, PlannedEnd = plannedEnd, ApprovedBudget = s.Budget, Status = s.Closed ? "Closed" : "Active" };
        db.Projects.Add(project);
        db.SaveChanges();

        // ---- milestones and activities (sequential, planned dates and costs add up to the approved budget)
        var acts = new List<Act>(); var msRows = new List<FMilestone>();
        var cursor = s.Start;
        for (var m = 0; m < 4; m++)
        {
            var mDays = Math.Max(10, (int)Math.Round(pd * TimeWeight[m]));
            var mStart = cursor; var mEnd = m == 3 ? plannedEnd : mStart.AddDays(mDays - 1);
            msRows.Add(new FMilestone { ProjectId = project.Id, Name = MilestoneNames[m], PlannedStart = mStart, PlannedEnd = mEnd });
            var names = ActivityNames[m]; var span = (mEnd.DayNumber - mStart.DayNumber + 1) / (double)names.Length;
            for (var a = 0; a < names.Length; a++)
                acts.Add(new Act
                {
                    Ms = m, Name = names[a], S = mStart.AddDays((int)Math.Round(a * span)), E = mStart.AddDays((int)Math.Round((a + 1) * span) - 1),
                    Cost = s.Budget * CostWeight[m] / names.Length * (0.9 + 0.2 * rng.NextDouble()), Crit = m == 2 || rng.NextDouble() < 0.25,
                    NoiseS = 0.95 + 0.1 * rng.NextDouble(), NoiseC = 0.95 + 0.1 * rng.NextDouble(),
                });
            cursor = mEnd.AddDays(1);
        }
        var scale = s.Budget / acts.Sum(a => a.Cost);
        foreach (var a in acts) a.Cost *= scale;
        db.Milestones.AddRange(msRows); db.SaveChanges();

        // ---- daily simulation of progress and cost, recorded every Friday (cumulative PV / EV / AC).
        // Work is sequential: an activity can only start when the previous one is finished, so a slow start pushes everything after it.
        var lastDate = s.Closed ? s.Start.AddDays(pd * 2 + 120) : AsOf;
        var snaps = new List<FSnapshot>(); DateOnly? actualEnd = null; double finalCost = 0;
        for (var day = s.Start; day <= lastDate; day = day.AddDays(1))
        {
            var elapsed = Clamp((day.DayNumber - s.Start.DayNumber) / (double)pd, 0, 1);
            var spi = Lerp(s.Spi0, s.Spi1, elapsed); var cpi = Lerp(s.Cpi0, s.Cpi1, elapsed);
            double pv = 0, ev = 0, ac = 0;
            for (var i = 0; i < acts.Count; i++)
            {
                var a = acts[i];
                var dur = Math.Max(1, a.E.DayNumber - a.S.DayNumber + 1);
                pv += a.Cost * Clamp((day.DayNumber - a.S.DayNumber) / (double)dur, 0, 1);
                DateOnly? effStart = i == 0 ? a.S : acts[i - 1].Finished is DateOnly f ? (f > a.S ? f : a.S) : null;
                if (effStart is DateOnly es && day >= es && a.Finished == null)
                {
                    var step = spi * a.NoiseS / dur;                       // share of the activity completed per day
                    a.PctMax = Math.Min(1, a.PctMax + step);
                    if (a.PctMax >= 0.99999) a.Finished = day;
                }
                a.AcMax = Math.Max(a.AcMax, a.Cost * a.PctMax / (cpi * a.NoiseC));
                ev += a.Cost * a.PctMax; ac += a.AcMax;
            }
            if (day.DayOfWeek == DayOfWeek.Friday)
                snaps.Add(new FSnapshot { ProjectId = project.Id, Week = day, Pv = Math.Round(pv), Ev = Math.Round(ev), Ac = Math.Round(ac) });
            if (s.Closed && ev >= 0.9995 * s.Budget)
            {
                var friday = day; while (friday.DayOfWeek != DayOfWeek.Friday) friday = friday.AddDays(1);
                if (snaps.Count == 0 || snaps[^1].Week < friday) snaps.Add(new FSnapshot { ProjectId = project.Id, Week = friday, Pv = Math.Round(pv), Ev = Math.Round(ev), Ac = Math.Round(ac) });
                actualEnd = day; finalCost = ac; break;
            }
        }
        if (s.Closed && actualEnd == null) { actualEnd = snaps[^1].Week; finalCost = snaps[^1].Ac; }
        db.Snapshots.AddRange(snaps);

        foreach (var a in acts)
            db.Activities.Add(new FActivity
            {
                ProjectId = project.Id, MilestoneId = msRows[a.Ms].Id, Name = a.Name, PlannedStart = a.S, PlannedEnd = a.E, PlannedCost = Math.Round(a.Cost),
                Critical = a.Crit, PercentComplete = Math.Round(a.PctMax * 100, 1), ActualCost = Math.Round(a.AcMax),
            });

        // ---- the PM's manual forecast (optimistic: the PM expects to recover most of the slip)
        var trueEnd = s.Start.AddDays((int)Math.Round(pd / s.Spi1) - 1); var trueCost = s.Budget / s.Cpi1;
        if (s.Closed)
        {
            project.ActualEnd = actualEnd; project.FinalCost = Math.Round(finalCost);
            var evalWeek = snaps.OrderBy(x => Math.Abs(x.Week.DayNumber - (s.Start.DayNumber + pd / 2))).First().Week;
            db.PmForecasts.Add(new FPmForecast
            {
                ProjectId = project.Id, AsOf = evalWeek, ForecastEnd = plannedEnd.AddDays((int)Math.Round(s.PmBias * (actualEnd!.Value.DayNumber - plannedEnd.DayNumber))),
                ForecastCost = Math.Round(s.Budget + s.PmBias * (finalCost - s.Budget)), Note = PmNotes[rng.Next(PmNotes.Length)],
            });
        }
        else
        {
            db.PmForecasts.Add(new FPmForecast
            {
                ProjectId = project.Id, AsOf = AsOf.AddDays(-14),
                ForecastEnd = plannedEnd.AddDays((int)Math.Round(s.PmBias * (trueEnd.DayNumber - plannedEnd.DayNumber)) + rng.Next(-3, 4)),
                ForecastCost = Math.Round(s.Budget + s.PmBias * (trueCost - s.Budget) + s.Budget * 0.005 * (rng.NextDouble() - 0.5)),
                Note = trueEnd > plannedEnd.AddDays(20) || trueCost > s.Budget * 1.05 ? PmNotes[rng.Next(0, 5)] : PmNotes[2],
            });
            // ---- risks (open risks have a probability and an impact in days and money)
            var picks = RiskLibrary.OrderBy(_ => rng.Next()).Take(3).ToList();
            if (s.Code is "NW-101" or "CT-202" or "FB-301") { picks.RemoveAll(x => x.Title == RiskLibrary[6].Title); picks.Insert(0, RiskLibrary[6]); picks = picks.Take(3).ToList(); }
            foreach (var (title, p, days, costPct) in picks)
                db.Risks.Add(new FRisk
                {
                    ProjectId = project.Id, Title = title, Probability = Math.Round(Clamp(p + 0.1 * (rng.NextDouble() - 0.5), 0.1, 0.9), 2),
                    ImpactDays = (int)Math.Round(days * (0.8 + 0.4 * rng.NextDouble())), ImpactCost = Math.Round(s.Budget * costPct * (0.8 + 0.4 * rng.NextDouble()) / 1000) * 1000,
                    Owner = s.Pm, Status = rng.NextDouble() < 0.3 ? "Mitigating" : "Open",
                });
        }
        db.SaveChanges();
    }
}
