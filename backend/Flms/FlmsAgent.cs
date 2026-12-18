using System.Diagnostics;

namespace Backend.Flms;

/// <summary>
/// The nightly agent. It reads one tenant's approved data and WRITES ONLY to the AI side (forecasts, proposed actions).
/// The same rules run on every project and every assumption is written out on the forecast.
/// </summary>
public static class FlmsAgent
{
    public static string M(double v) => Math.Abs(v) >= 1_000_000 ? $"${v / 1_000_000:0.00}M" : $"${v / 1_000:0}k";

    public static RunInfo Run(TenantData t, DateTime today, string trigger, FlmsUser? by)
    {
        var sw = Stopwatch.StartNew();
        string runId = "R" + DateTime.Now.ToString("yyyyMMdd-HHmmss");
        string before = t.ApprovedChecksum();
        int newActions = 0;
        lock (t.Lock)
        {
            foreach (var p in t.Projects)
            {
                var f = Forecast(p, t.Weeks[p.Id], t.Tasks[p.Id], t.Risks[p.Id], runId, today);
                t.Forecasts[p.Id] = f;
                newActions += ProposeActions(t, p, f, t.Tasks[p.Id], runId);
                foreach (var mf in ForecastMilestones(t.Milestones[p.Id], t.Weeks[p.Id], p, f, runId, today)) t.MilestoneForecasts[mf.MilestoneId] = mf;
            }
        }
        sw.Stop();
        string after = t.ApprovedChecksum();
        var fs = t.Forecasts.Values;
        var info = new RunInfo(runId, DateTime.Now, trigger, t.Projects.Count, fs.Count(x => x.Rag == "Red"), fs.Count(x => x.Rag == "Amber"), fs.Count(x => x.Rag == "Green"),
            sw.ElapsedMilliseconds, newActions, before, after, before == after);
        lock (t.Lock) t.LastRun = info;
        if (by != null) t.Log(by, "AGENT_RUN", $"{runId}: {t.Projects.Count} projects, {info.Red} red / {info.Amber} amber / {info.Green} green, {newActions} new actions, approved data unchanged={info.ApprovedUnchanged}");
        return info;
    }

    // ------------------------------------------------------------------ milestones
    /// <summary>Milestone date = when cumulative progress reaches the milestone share, at the project's blended weekly rate. Done milestones use the week progress actually crossed the line.</summary>
    public static List<MilestoneForecast> ForecastMilestones(List<Milestone> ms, List<WeekPoint> weeks, Project p, AiForecast f, string runId, DateTime today)
    {
        var res = new List<MilestoneForecast>();
        double now = weeks[^1].Ev / p.Budget, rate = Math.Max(f.WeeklyRate, 0.002);
        double prev = 0;
        foreach (var m in ms)
        {
            double span = m.CumWeight - prev; prev = m.CumWeight;
            double pct = Math.Clamp((now - (m.CumWeight - span)) / span, 0, 1);
            if (now >= m.CumWeight - 1e-9)
            {
                var w = weeks.FirstOrDefault(x => x.Ev / p.Budget >= m.CumWeight - 1e-9) ?? weeks[^1];
                int slip = (int)Math.Round((w.Week - m.PlannedDate).TotalDays);
                res.Add(new MilestoneForecast(m.Id, p.Id, runId, "Completed", w.Week, w.Week, slip, slip > 14 ? "Red" : slip > 5 ? "Amber" : "Green", 100,
                    $"Reached in the week of {w.Week:d MMM yyyy} ({(slip > 0 ? slip + " days late" : "on time or early")}). Based on recorded progress."));
            }
            else
            {
                double weeksToGo = (m.CumWeight - now) / rate;
                var date = today.AddDays(Math.Round(weeksToGo * 7));
                int slip = (int)Math.Round((date - m.PlannedDate).TotalDays);
                res.Add(new MilestoneForecast(m.Id, p.Id, runId, pct > 0 ? "In progress" : "Not started", date, null, slip, slip > 14 ? "Red" : slip > 5 ? "Amber" : "Green", Math.Round(pct * 100),
                    $"Needs {(m.CumWeight - now):P1} more of the project scope; at {rate:P1} per week that is about {weeksToGo:0.0} weeks from today."));
            }
        }
        return res;
    }

    // ------------------------------------------------------------------ forecast
    public static AiForecast Forecast(Project p, List<WeekPoint> weeks, List<ProjTask> tasks, List<Risk> risks, string runId, DateTime today)
    {
        var last = weeks[^1]; double bac = p.Budget;
        double pc = last.Ev / bac, pp = last.Pv / bac;
        int elapsed = weeks.Count - 1;
        int k = Math.Min(4, elapsed);
        var back = weeks[^(k + 1)];

        // cost: estimate at completion = actual cost + remaining work / cost performance
        double cpiCum = last.Ev / Math.Max(1, last.Ac);
        double cpiRecent = (last.Ev - back.Ev) / Math.Max(1, last.Ac - back.Ac);
        double cpi = Math.Clamp(0.5 * cpiCum + 0.5 * cpiRecent, 0.5, 1.5);
        double eac = last.Ac + (bac - last.Ev) / cpi;

        // time: remaining scope / blended weekly progress rate
        double rateCum = pc / Math.Max(1, elapsed), rateRecent = (last.Ev - back.Ev) / bac / Math.Max(1, k);
        double rate = Math.Max(0.002, 0.5 * rateCum + 0.5 * rateRecent);
        double remWeeks = (1 - pc) / rate;
        var end = today.AddDays(Math.Round(remWeeks * 7));
        double plannedWeeksLeft = Math.Max(0.5, (p.PlannedEnd - today).TotalDays / 7);
        double needed = (1 - pc) / plannedWeeksLeft;
        double spi = last.Ev / Math.Max(1, last.Pv);

        // risk-adjusted view: probability x impact for open risks (impacts assumed to add up)
        var impacts = risks.Where(r => r.Status == "Open")
            .Select(r => new RiskImpact(r.Id, r.Title, r.Probability, Math.Round(r.Probability * r.ImpactDays, 1), Rnd.To(r.Probability * r.ImpactCost, 100), r.ImpactDays, r.ImpactCost))
            .OrderByDescending(x => x.ExpectedCost).ToList();
        double expCost = impacts.Sum(x => x.ExpectedCost), expDays = impacts.Sum(x => x.ExpectedDays);

        double overrun = (eac - bac) / bac; int slip = (int)Math.Round((end - p.PlannedEnd).TotalDays);
        string rag = overrun > 0.10 || slip > 21 ? "Red" : overrun > 0.03 || slip > 7 ? "Amber" : "Green";
        int conf = elapsed >= 12 ? 2 : elapsed >= 6 ? 1 : 0;
        if (Math.Abs(cpiRecent - cpiCum) > 0.15) conf = Math.Max(0, conf - 1);
        string confidence = new[] { "Low", "Medium", "High" }[conf];

        var assumptions = new List<string>
        {
            $"Remaining work will cost at a CPI of {cpi:0.00}: 50% whole-project CPI ({cpiCum:0.00}) and 50% last {k} weeks ({cpiRecent:0.00}).",
            $"Progress continues at {rate:P1} of scope per week: 50% whole-project average ({rateCum:P1}) and 50% last {k} weeks ({rateRecent:P1}).",
            $"Approved scope and budget are unchanged (budget {M(bac)}, planned finish {p.PlannedEnd:d MMM yyyy}).",
            $"Uses actuals up to {last.Week:d MMM yyyy}. No holidays, seasonality or team changes are modelled.",
            $"Risk-adjusted view adds probability x impact for {impacts.Count} open risks and assumes their delays add up one after another."
        };
        return new AiForecast(p.Id, runId, DateTime.Now, Rnd.To(eac, 100), end, Rnd.To(eac + expCost, 100), end.AddDays(Math.Round(expDays)), Math.Round(cpi, 2), Math.Round(spi, 2),
            Math.Round(pc, 3), Math.Round(pp, 3), Math.Round(rate, 4), Math.Round(needed, 4), confidence, rag, slip, Math.Round(overrun, 3), assumptions, impacts);
    }

    // ------------------------------------------------------------------ corrective actions
    static int ProposeActions(TenantData t, Project p, AiForecast f, List<ProjTask> tasks, string runId)
    {
        if (f.Rag == "Green") return 0;
        int added = 0;
        void Add(string title, string why, int days, double cost)
        {
            var existing = t.Actions.FirstOrDefault(a => a.ProjectId == p.Id && a.Title == title);
            if (existing != null) { if (existing.Status == "Proposed") { existing.Rationale = why; existing.RunId = runId; existing.EstDaysSaved = days; existing.EstCostDelta = cost; } return; }
            t.Actions.Add(new CorrectiveAction { Id = t.NextAction(), ProjectId = p.Id, Title = title, Rationale = why, EstDaysSaved = days, EstCostDelta = cost, RunId = runId });
            added++;
        }
        double over = f.Eac - p.Budget;
        if (f.OverrunPct > 0.03)
            Add("Freeze discretionary spend and review the burn rate",
                $"AI forecast cost is {M(f.Eac)} against a budget of {M(p.Budget)} ({f.OverrunPct:P0} over) with CPI {f.Cpi:0.00}.", 0, -Rnd.To(over * 0.3, 1000));
        var worst = tasks.OrderByDescending(x => x.SlipDays).FirstOrDefault();
        if (f.SlipDays > 7 && worst is { SlipDays: > 0 })
            Add($"Add two people to '{worst.Name}'",
                $"'{worst.Name}' is {worst.SlipDays} days behind plan{(worst.Cause != null ? " because " + worst.Cause : "")}. Forecast finish is {f.SlipDays} days late.",
                Math.Min(f.SlipDays, (int)Math.Round(worst.SlipDays * 0.5) + 3), Rnd.To(p.Budget * 0.012, 1000));
        var top = f.RiskImpacts.FirstOrDefault();
        if (top != null)
        {
            var risk = t.Risks[p.Id].First(r => r.Id == top.RiskId);
            Add($"Mitigate: {top.Title}", $"{risk.Mitigation}. Expected impact if left alone: about {top.ExpectedDays:0} days and {M(top.ExpectedCost)}.",
                (int)Math.Round(top.ExpectedDays * 0.7), -Rnd.To(top.ExpectedCost * 0.5, 100));
        }
        if (f.Rag == "Red")
            Add("Escalate to the BU head for a re-baseline decision", $"Both measures are outside tolerance (cost {f.OverrunPct:P0} over, finish {f.SlipDays} days late). The approved plan may no longer be realistic.", 0, 0);
        return added;
    }

    // ------------------------------------------------------------------ weekly red / amber summary
    public static string Headline(Project p, AiForecast f)
    {
        var parts = new List<string>();
        if (f.OverrunPct > 0.01) parts.Add($"forecast {M(f.Eac - p.Budget)} over budget ({f.OverrunPct:P0})");
        if (f.SlipDays > 3) parts.Add($"finish {f.SlipDays} days late");
        if (parts.Count == 0) parts.Add("on track");
        return string.Join(", ", parts);
    }

    public static List<OutboxMail> WeeklySummaries(TenantData t, IReadOnlyList<FlmsUser> users, DateTime today, string? onlyBu)
    {
        var made = new List<OutboxMail>();
        var monday = today.AddDays(-(((int)today.DayOfWeek + 6) % 7));
        lock (t.Lock)
        {
            foreach (var g in t.Projects.GroupBy(p => p.Bu).Where(g => onlyBu == null || g.Key == onlyBu))
            {
                var to = users.FirstOrDefault(u => u.TenantId == t.TenantId && u.Role == "BUHead" && u.Bu == g.Key) ?? users.First(u => u.TenantId == t.TenantId && u.Role == "Admin");
                string toText = to.Name + (to.Role == "BUHead" ? " (BU head)" : " (admin, no BU head for this unit)");
                var lines = g.Select(p => (p, f: t.Forecasts[p.Id])).OrderBy(x => x.f.Rag == "Red" ? 0 : x.f.Rag == "Amber" ? 1 : 2).ThenByDescending(x => x.f.OverrunPct)
                    .Select(x => new RagLine(x.p.Code, x.p.Name, x.f.Rag, Headline(x.p, x.f))).ToList();
                int r = lines.Count(l => l.Rag == "Red"), a = lines.Count(l => l.Rag == "Amber"), gr = lines.Count(l => l.Rag == "Green");
                string subject = $"Weekly project status - {g.Key} - week of {monday:d MMM yyyy}: {r} red, {a} amber, {gr} green";
                string body = subject + "\n\n" + string.Join("\n", lines.Where(l => l.Rag != "Green").Select(l => $"[{l.Rag.ToUpper()}] {l.Code} {l.Name}: {l.Headline}")) +
                    (gr > 0 ? $"\n\n{gr} project(s) are green." : "") + "\n\nThese are AI forecasts, not approved numbers. Approved budgets and dates are unchanged.";
                made.Add(new OutboxMail(t.NextMail(), toText, g.Key, subject, body, DateTime.Now, r, a, gr, lines));
            }
        }
        return made;
    }
}
