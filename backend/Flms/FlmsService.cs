using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;

namespace Backend.Flms;

/// <summary>
/// FLMS forecasting agent. Rules it follows (the "problems and solutions" of the brief):
///  - runs the same documented logic on EVERY project each night and stores AI forecasts in their OWN tables (approved data is only read)
///  - compares the PM's manual forecast with the AI forecast for finish date and final cost
///  - turns every risk into days and dollars, suggests corrective actions that the PM accepts, edits or rejects
///  - answers questions from the data of the signed-in user's tenant only (one database per tenant)
/// </summary>
public class FlmsService(TenantDbFactory factory, ILogger<FlmsService> log)
{
    public static readonly FlmsUser[] Users =
    {
        new("nw.pmo", "Asha Rao", "PMO", "northwind", null, null, "Sees every business unit of Northwind Infrastructure"),
        new("nw.bu.roads", "Vikram Shah", "BU head", "northwind", "Roads", null, "Sees the Roads business unit only"),
        new("nw.pm.priya", "Priya Nair", "Project manager", "northwind", null, "Priya Nair", "Sees her own projects only; can accept, edit or reject actions"),
        new("nw.pm.dev", "Dev Malhotra", "Project manager", "northwind", null, "Dev Malhotra", "Sees his own projects only"),
        new("ct.pmo", "Elena Costa", "PMO", "contoso", null, null, "Sees every business unit of Contoso Energy (another client organisation)"),
        new("fb.pmo", "Omar Haddad", "PMO", "fabrikam", null, null, "Sees every business unit of Fabrikam Telecom (another client organisation)"),
    };

    static readonly Dictionary<string, string> SampleCode = new() { ["northwind"] = "NW-101", ["contoso"] = "CT-201", ["fabrikam"] = "FB-301" };
    readonly Dictionary<string, RunResult> _lastRun = new();
    static readonly object Gate = new();
    static string D(DateOnly d) => d.ToString("yyyy-MM-dd");
    static string M(double v) => FlmsForecaster.Money(v);

    public FlmsUser? User(string id) => Users.FirstOrDefault(u => u.Id == id);
    public List<FlmsUserDto> UserDtos() => Users.Select(u => new FlmsUserDto(u.Id, u.Name, u.Role, u.Tenant, factory.TenantName(u.Tenant), factory.FileName(u.Tenant), u.Scope)).ToList();

    // =================================================================== start-up
    public void Initialize()
    {
        foreach (var (key, _) in TenantDbFactory.Tenants)
        {
            using var db = factory.Open(key);
            db.Database.EnsureCreated();
            if (!db.Projects.Any()) FlmsSeed.Seed(db, key);
            if (!db.AiForecasts.Any()) RunNightly(key);
        }
        log.LogInformation("FLMS: tenant databases ready.");
    }

    static IQueryable<FProject> InScope(FlmsDbContext db, FlmsUser u) =>
        u.Role switch
        {
            "PMO" => db.Projects,
            "BU head" => db.Projects.Where(p => p.BusinessUnit == u.BusinessUnit),
            _ => db.Projects.Where(p => p.ProjectManager == u.ManagerName),
        };

    // =================================================================== nightly run
    /// <summary>The agent's nightly job for a whole tenant. It reads the approved tables and writes ONLY AI forecasts and AI actions.</summary>
    public RunResult RunNightly(string tenant)
    {
        lock (Gate)
        {
            var sw = Stopwatch.StartNew();
            using var db = factory.Open(tenant);
            var before = Checksum(db);
            var runAt = DateTime.UtcNow; int fcs = 0, acts = 0;
            var projects = db.Projects.Where(p => p.Status == "Active").ToList();
            foreach (var p in projects)
            {
                var snaps = db.Snapshots.Where(s => s.ProjectId == p.Id).ToList();
                var risks = db.Risks.Where(r => r.ProjectId == p.Id).ToList();
                var activities = db.Activities.Where(a => a.ProjectId == p.Id).ToList();
                var fc = FlmsForecaster.Forecast(p.PlannedStart, p.PlannedEnd, p.ApprovedBudget, snaps, risks, FlmsSeed.AsOf);
                var rag = FlmsForecaster.Rag(fc.End.DayNumber - p.PlannedEnd.DayNumber, (fc.Cost - p.ApprovedBudget) / p.ApprovedBudget);
                db.AiForecasts.Add(new FAiForecast
                {
                    ProjectId = p.Id, RunAt = runAt, AsOf = FlmsSeed.AsOf, BaseEnd = fc.BaseEnd, BaseCost = fc.BaseCost, RiskDays = fc.RiskDays, RiskCost = fc.RiskCost,
                    ForecastEnd = fc.End, ForecastCost = fc.Cost, Cpi = Math.Round(fc.Cpi, 3), Spi = Math.Round(fc.Spi, 3), Rag = rag, AssumptionsJson = JsonSerializer.Serialize(fc.Assumptions),
                });
                fcs++;
                db.AiActions.RemoveRange(db.AiActions.Where(a => a.ProjectId == p.Id && a.Decision == "Pending"));   // decided actions are kept
                var fresh = FlmsForecaster.Actions(p, activities, risks, fc, FlmsSeed.AsOf, runAt);
                db.AiActions.AddRange(fresh); acts += fresh.Count;
            }
            db.SaveChanges();
            var after = Checksum(db);
            var res = new RunResult(projects.Count, fcs, acts, sw.ElapsedMilliseconds, before, after, before == after, runAt.ToString("yyyy-MM-dd HH:mm:ss") + " UTC", factory.TenantName(tenant), factory.FileName(tenant));
            _lastRun[tenant] = res;
            return res;
        }
    }

    /// <summary>Fingerprint of everything the agent must NOT change (approved plan, progress, risks, PM forecasts).</summary>
    static string Checksum(FlmsDbContext db)
    {
        var sb = new StringBuilder();
        void Add<T>(IEnumerable<T> rows) { foreach (var r in rows) sb.Append(JsonSerializer.Serialize(r)); }
        Add(db.Projects.AsNoTracking().OrderBy(x => x.Id)); Add(db.Milestones.AsNoTracking().OrderBy(x => x.Id)); Add(db.Activities.AsNoTracking().OrderBy(x => x.Id));
        Add(db.Risks.AsNoTracking().OrderBy(x => x.Id)); Add(db.Snapshots.AsNoTracking().OrderBy(x => x.Id)); Add(db.PmForecasts.AsNoTracking().OrderBy(x => x.Id));
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(sb.ToString())))[..16];
    }

    public RunResult RunForUser(FlmsUser u) => RunNightly(u.Tenant);

    // =================================================================== portfolio: plan vs PM vs AI
    PortfolioRow? Row(FlmsDbContext db, FProject p)
    {
        var pm = db.PmForecasts.Where(x => x.ProjectId == p.Id).OrderByDescending(x => x.AsOf).FirstOrDefault();
        var ai = db.AiForecasts.Where(x => x.ProjectId == p.Id).OrderByDescending(x => x.RunAt).FirstOrDefault();
        if (pm == null || ai == null) return null;
        var last = db.Snapshots.Where(s => s.ProjectId == p.Id).OrderByDescending(s => s.Week).First();
        var pmDelay = pm.ForecastEnd.DayNumber - p.PlannedEnd.DayNumber; var aiDelay = ai.ForecastEnd.DayNumber - p.PlannedEnd.DayNumber;
        return new PortfolioRow(p.Code, p.Name, p.BusinessUnit, p.ProjectManager, p.Status, D(p.PlannedStart), D(p.PlannedEnd), p.ApprovedBudget, last.Ac, Math.Round(100 * last.Ev / p.ApprovedBudget, 1),
            D(pm.ForecastEnd), pm.ForecastCost, D(pm.AsOf), pm.Note,
            D(ai.ForecastEnd), ai.ForecastCost, D(ai.BaseEnd), ai.BaseCost, ai.RiskDays, ai.RiskCost, ai.Cpi, ai.Spi, ai.Rag, ai.RunAt.ToString("yyyy-MM-dd HH:mm") + " UTC",
            pmDelay, pm.ForecastCost - p.ApprovedBudget, aiDelay, ai.ForecastCost - p.ApprovedBudget, Math.Round(100 * (ai.ForecastCost - p.ApprovedBudget) / p.ApprovedBudget, 1),
            ai.ForecastEnd.DayNumber - pm.ForecastEnd.DayNumber, ai.ForecastCost - pm.ForecastCost);
    }

    public List<PortfolioRow> Portfolio(FlmsUser u)
    {
        using var db = factory.Open(u.Tenant);
        return InScope(db, u).Where(p => p.Status == "Active").OrderBy(p => p.Code).ToList().Select(p => Row(db, p)).Where(r => r != null).Select(r => r!).ToList();
    }

    public ProjectDetail? Detail(FlmsUser u, string code)
    {
        using var db = factory.Open(u.Tenant);
        var p = InScope(db, u).FirstOrDefault(x => x.Code == code && x.Status == "Active");
        if (p == null) return null;
        var row = Row(db, p); if (row == null) return null;
        var asOf = FlmsSeed.AsOf;

        var ms = db.Milestones.Where(m => m.ProjectId == p.Id).ToDictionary(m => m.Id, m => m.Name);
        var acts = db.Activities.Where(a => a.ProjectId == p.Id).OrderBy(a => a.PlannedStart).ToList();
        var actRows = acts.Select(a =>
        {
            var plan = FlmsForecaster.PlannedPct(a, asOf); var ev = a.PlannedCost * a.PercentComplete / 100;
            return new ActivityRow(ms[a.MilestoneId], a.Name, D(a.PlannedStart), D(a.PlannedEnd), a.Critical, Math.Round(plan, 0), a.PercentComplete, a.PlannedCost, a.ActualCost,
                a.ActualCost > 0 ? Math.Round(ev / a.ActualCost, 2) : 1, plan - a.PercentComplete > 8 && a.PercentComplete < 100);
        }).ToList();

        var risks = db.Risks.Where(r => r.ProjectId == p.Id).ToList().Select(r =>
            new RiskRow(r.Title, r.Owner, r.Probability, r.ImpactDays, r.ImpactCost, Math.Round(r.Probability * r.ImpactDays, 1), Math.Round(r.Probability * r.ImpactCost), r.Status))
            .OrderByDescending(r => r.ExpectedCost).ToList();

        // weekly curve: planned (from the activity plan), earned and actual (history), then the two forecasts as straight lines to their end
        var snaps = db.Snapshots.Where(s => s.ProjectId == p.Id).OrderBy(s => s.Week).ToList();
        var lastEnd = new[] { p.PlannedEnd, DateOnly.Parse(row.AiEnd), DateOnly.Parse(row.PmEnd) }.Max().AddDays(14);
        var lastSnap = snaps[^1];
        double? Line(DateOnly w, DateOnly end, double cost) => w < lastSnap.Week ? null : w >= end ? cost : lastSnap.Ac + (cost - lastSnap.Ac) * (w.DayNumber - lastSnap.Week.DayNumber) / Math.Max(1.0, end.DayNumber - lastSnap.Week.DayNumber);
        var curve = new List<CurvePoint>();
        var snapByWeek = snaps.ToDictionary(s => s.Week);
        for (var w = snaps[0].Week; w <= lastEnd; w = w.AddDays(7))
        {
            var pv = acts.Sum(a => a.PlannedCost * Math.Max(0, Math.Min(1, (w.DayNumber - a.PlannedStart.DayNumber) / (double)Math.Max(1, a.PlannedEnd.DayNumber - a.PlannedStart.DayNumber + 1))));
            snapByWeek.TryGetValue(w, out var sn);
            curve.Add(new CurvePoint(D(w), Math.Round(pv), sn?.Ev, sn?.Ac, Line(w, DateOnly.Parse(row.AiEnd), row.AiCost), Line(w, DateOnly.Parse(row.PmEnd), row.PmCost)));
        }

        var ai = db.AiForecasts.Where(x => x.ProjectId == p.Id).OrderByDescending(x => x.RunAt).First();
        var assumptions = JsonSerializer.Deserialize<List<string>>(ai.AssumptionsJson) ?? new();
        var actions = db.AiActions.Where(a => a.ProjectId == p.Id).OrderBy(a => a.Decision == "Pending" ? 0 : 1).ThenByDescending(a => a.SavesDays + a.SavesCost / 100000).ToList()
            .Select(a => new ActionRow(a.Id, a.Title, a.Detail, a.Basis, a.SavesDays, a.SavesCost, a.Decision, a.EditedText, a.DecidedBy)).ToList();
        var history = db.AiForecasts.Where(x => x.ProjectId == p.Id).OrderByDescending(x => x.RunAt).Take(8).ToList().Select(h => new ForecastHistoryRow(h.RunAt.ToString("yyyy-MM-dd HH:mm"), D(h.ForecastEnd), h.ForecastCost)).ToList();
        var canDecide = u.Role == "PMO" || (u.Role == "Project manager" && p.ProjectManager == u.ManagerName);
        return new ProjectDetail(row, actRows, risks, curve, assumptions, actions, history, canDecide, D(asOf));
    }

    // =================================================================== PM decision on a suggested action
    public (ActionRow? Row, string? Error) Decide(FlmsUser u, int actionId, string decision, string? edited)
    {
        using var db = factory.Open(u.Tenant);
        var action = db.AiActions.Find(actionId);
        var project = action == null ? null : InScope(db, u).FirstOrDefault(p => p.Id == action.ProjectId);
        if (action == null || project == null) return (null, "Action not found.");
        if (!(u.Role == "PMO" || (u.Role == "Project manager" && project.ProjectManager == u.ManagerName))) return (null, "Only the project manager (or the PMO) can decide on actions.");
        if (decision is not ("Accepted" or "Edited" or "Rejected")) return (null, "decision must be Accepted, Edited or Rejected.");
        if (decision == "Edited" && string.IsNullOrWhiteSpace(edited)) return (null, "Please write the edited action.");
        action.Decision = decision; action.EditedText = decision == "Edited" ? edited!.Trim() : null; action.DecidedBy = u.Name; action.DecidedAt = DateTime.UtcNow;
        db.SaveChanges();   // only the AI action table changes - the approved plan is untouched
        return (new ActionRow(action.Id, action.Title, action.Detail, action.Basis, action.SavesDays, action.SavesCost, action.Decision, action.EditedText, action.DecidedBy), null);
    }

    // =================================================================== weekly red / amber summary
    public WeeklySummary Summary(FlmsUser u)
    {
        var rows = Portfolio(u);
        var bus = rows.GroupBy(r => r.Bu).OrderBy(g => g.Key).Select(g => new SummaryBu(g.Key,
            g.Count(r => r.Rag == "Green"), g.Count(r => r.Rag == "Amber"), g.Count(r => r.Rag == "Red"),
            g.Where(r => r.Rag != "Green").OrderByDescending(r => r.Rag == "Red").ThenByDescending(r => r.AiOverPct)
             .Select(r => new SummaryProject(r.Code, r.Name, r.Pm, r.Rag, r.AiDelayDays, r.AiOverPct,
                 $"Forecast {(r.AiDelayDays > 0 ? r.AiDelayDays + " days late" : "on time")} and {(r.AiOver > 0 ? M(r.AiOver) + " (" + r.AiOverPct.ToString("0.0") + "%) over budget" : "within budget")}; PM expects {(r.PmDelayDays > 0 ? r.PmDelayDays + " days late" : "on time")}, {(r.PmOver > 0 ? M(r.PmOver) + " over" : "on budget")}.")).ToList())).ToList();
        var audience = u.Role switch { "PMO" => "Sent to every BU head and the PMO", "BU head" => $"Sent to the BU head of {u.BusinessUnit}", _ => "Your projects" };
        return new WeeklySummary(D(FlmsSeed.AsOf), audience, bus);
    }

    // =================================================================== back-test: PM forecast vs AI forecast on finished projects
    public BacktestResult Backtest(FlmsUser u)
    {
        using var db = factory.Open(u.Tenant);
        var rows = new List<BacktestRow>();
        foreach (var p in InScope(db, u).Where(x => x.Status == "Closed").OrderBy(x => x.Code).ToList())
        {
            var pm = db.PmForecasts.Where(x => x.ProjectId == p.Id).OrderBy(x => x.AsOf).First();
            var snaps = db.Snapshots.Where(s => s.ProjectId == p.Id && s.Week <= pm.AsOf).ToList();
            var fc = FlmsForecaster.Forecast(p.PlannedStart, p.PlannedEnd, p.ApprovedBudget, snaps, new List<FRisk>(), pm.AsOf);   // what the agent would have said on the same day
            var actualEnd = p.ActualEnd!.Value; var final = p.FinalCost!.Value;
            rows.Add(new BacktestRow(p.Code, p.Name, D(pm.AsOf), D(p.PlannedEnd), D(actualEnd), p.ApprovedBudget, final,
                D(pm.ForecastEnd), pm.ForecastCost, D(fc.BaseEnd), fc.BaseCost,
                pm.ForecastEnd.DayNumber - actualEnd.DayNumber, fc.BaseEnd.DayNumber - actualEnd.DayNumber,
                Math.Round(100 * (pm.ForecastCost - final) / final, 1), Math.Round(100 * (fc.BaseCost - final) / final, 1)));
        }
        double Avg(IEnumerable<double> v) { var l = v.ToList(); return l.Count == 0 ? 0 : Math.Round(l.Average(), 1); }
        return new BacktestResult(rows, Avg(rows.Select(r => Math.Abs(r.PmCostErrorPct))), Avg(rows.Select(r => Math.Abs(r.AiCostErrorPct))),
            Avg(rows.Select(r => (double)Math.Abs(r.PmDaysError))), Avg(rows.Select(r => (double)Math.Abs(r.AiDaysError))));
    }

    // =================================================================== data safety view
    public SafetyInfo Safety(FlmsUser u)
    {
        using var db = factory.Open(u.Tenant);
        var tables = new List<TableInfo>
        {
            new("projects (approved plan and budget)", "Approved · read-only for the agent", db.Projects.Count()), new("milestones", "Approved · read-only for the agent", db.Milestones.Count()),
            new("activities (plan, progress, spend)", "Approved · read-only for the agent", db.Activities.Count()), new("risks", "Approved · read-only for the agent", db.Risks.Count()),
            new("weekly snapshots (PV, EV, AC)", "Approved · read-only for the agent", db.Snapshots.Count()), new("PM manual forecasts", "Approved · read-only for the agent", db.PmForecasts.Count()),
            new("ai_forecasts", "Written by the agent", db.AiForecasts.Count()), new("ai_actions (suggested actions and PM decisions)", "Written by the agent", db.AiActions.Count()),
        };
        _lastRun.TryGetValue(u.Tenant, out var last);
        return new SafetyInfo(u.Tenant, factory.TenantName(u.Tenant), factory.FileName(u.Tenant), tables, Checksum(db), last,
            SampleCode.Where(kv => kv.Key != u.Tenant).Select(kv => kv.Value).ToList());
    }

    // =================================================================== chat: answers come from the data of the signed-in tenant only
    public AskResult Ask(FlmsUser u, string question, string? projectCode)
    {
        using var db = factory.Open(u.Tenant);
        var visible = InScope(db, u).Where(p => p.Status == "Active").OrderBy(p => p.Code).ToList();
        var ql = question.ToLowerInvariant();
        var intent = Regex.IsMatch(ql, @"\b(late|delay|delayed|behind|schedule|finish|end date|complete|completion|when)\b") ? "schedule"
            : Regex.IsMatch(ql, @"\b(cost|budget|spend|spent|overspend|over budget|money|expen|dollar)") ? "cost"
            : Regex.IsMatch(ql, @"\brisks?\b") ? "risks"
            : Regex.IsMatch(ql, @"\b(action|actions|should|fix|recover|improve|do about)\b") ? "actions"
            : Regex.IsMatch(ql, @"\b(red|amber|which projects|portfolio|all projects|summary of)\b") ? "portfolio" : "status";

        // ---- which project?
        FProject? project = null; string? named = null;
        if (!string.IsNullOrWhiteSpace(projectCode)) project = visible.FirstOrDefault(p => p.Code == projectCode);
        if (project == null)
        {
            var code = Regex.Match(question, @"\b[A-Z]{2}-\d{3}\b");
            if (code.Success) { project = visible.FirstOrDefault(p => p.Code == code.Value); if (project == null) named = code.Value; }
        }
        if (project == null && named == null)
        {
            var phrase = Regex.Match(question, @"\b[Pp]roject\s+([A-Za-z0-9][\w\-]*(?:\s+[A-Z][\w\-]*){0,3})");
            var byName = visible.Where(p => ql.Contains(p.Name.ToLowerInvariant())).ToList();
            if (byName.Count == 0 && phrase.Success)
            {
                // "Project Orion" may be a short name; "Project Orion Solar Park" must really be (part of) one of the user's projects
                var text = phrase.Groups[1].Value.Trim().ToLowerInvariant();
                byName = visible.Where(p => p.Name.ToLowerInvariant().Contains(text)).ToList();
                if (byName.Count == 0) named = phrase.Groups[1].Value.Trim();
            }
            else if (byName.Count == 0)
                byName = visible.Where(p => p.Name.Split(' ').Any(w => w.Length >= 5 && Regex.IsMatch(ql, $@"\b{Regex.Escape(w.ToLowerInvariant())}\b") && visible.Count(v => v.Name.Contains(w, StringComparison.OrdinalIgnoreCase)) == 1)).ToList();
            if (named == null)
            {
                if (byName.Count == 1) project = byName[0];
                else if (byName.Count > 1)
                    return new AskResult("clarify", "Several of your projects match. Which one do you mean?\n" + string.Join("\n", byName.Select(p => $"• {p.Name} ({p.Code})")), new(), null, intent);
            }
        }
        if (project == null && named != null)
            return new AskResult("not_found", $"I can't find a project called \"{named}\" in {factory.TenantName(u.Tenant)}'s data that you are allowed to see. I only answer from the signed-in user's own organisation, and I won't guess.", new(), null, intent);

        if (project == null)
        {
            if (intent == "portfolio" || intent == "status")
            {
                var rows = Portfolio(u); var red = rows.Where(r => r.Rag == "Red").ToList(); var amber = rows.Where(r => r.Rag == "Amber").ToList();
                var sb = new StringBuilder($"{rows.Count} active project(s) in your scope: {red.Count} red, {amber.Count} amber, {rows.Count - red.Count - amber.Count} green (AI forecast against the approved plan).");
                var src = new List<string>();
                foreach (var r in red.Concat(amber))
                {
                    sb.Append($"\n• {r.Name} ({r.Code}) – {r.Rag}: {(r.AiDelayDays > 0 ? r.AiDelayDays + " days late" : "on time")}, {(r.AiOver > 0 ? M(r.AiOver) + " over budget" : "within budget")}");
                    src.Add($"{r.Code}: AI forecast {r.AiEnd}, {M(r.AiCost)} vs approved {M(r.Budget)}");
                }
                return new AskResult("answered", sb.ToString(), src, null, "portfolio");
            }
            return new AskResult("clarify", "Which project do you mean? Name it (for example \"Why is Orion Highway Upgrade late?\") or select one in the list.", new(), null, intent);
        }

        var row = Row(db, project)!;
        var acts = db.Activities.Where(a => a.ProjectId == project.Id).ToList();
        var risks = db.Risks.Where(r => r.ProjectId == project.Id).ToList();
        var asOf = FlmsSeed.AsOf; var sources = new List<string>();
        var behind = acts.Where(a => a.PercentComplete < 100).Select(a => (A: a, Plan: FlmsForecaster.PlannedPct(a, asOf))).Where(x => x.Plan - x.A.PercentComplete > 8)
            .OrderByDescending(x => (x.Plan - x.A.PercentComplete) * x.A.PlannedCost).Take(3).ToList();
        var last = db.Snapshots.Where(s => s.ProjectId == project.Id).OrderByDescending(s => s.Week).First();
        var ai = db.AiForecasts.Where(x => x.ProjectId == project.Id).OrderByDescending(x => x.RunAt).First();
        var head = $"{project.Name} ({project.Code})";

        switch (intent)
        {
            case "schedule":
            {
                var delay = row.AiDelayDays;
                var sb = new StringBuilder(delay > 7
                    ? $"{head} is forecast to finish on {row.AiEnd}, {delay} days after the planned {row.PlannedEnd}. The PM's own forecast is {row.PmEnd} ({(row.PmDelayDays > 0 ? row.PmDelayDays + " days late" : "on time")})."
                    : $"{head} is not late: forecast finish {row.AiEnd} against the planned {row.PlannedEnd} ({delay} days).");
                sources.Add($"Weekly snapshot {D(last.Week)}: planned value {M(last.Pv)}, earned value {M(last.Ev)}");
                if (delay > 0)
                {
                    sb.Append($"\nWhy:\n• Work is running at {ai.Spi:0.00} of the planned speed (SPI: whole project {Math.Round(row.Spi == 0 ? 0 : (last.Pv > 0 ? last.Ev / last.Pv : 1), 2):0.00}), so the base finish moves to {row.AiBaseEnd}.");
                    foreach (var (a, plan) in behind)
                    {
                        sb.Append($"\n• \"{a.Name}\" is behind: planned {plan:0}% by now, reported {a.PercentComplete:0}%{(a.Critical ? " (critical activity)" : "")}.");
                        sources.Add($"Activity \"{a.Name}\": planned {plan:0}%, actual {a.PercentComplete:0}%, planned finish {D(a.PlannedEnd)}");
                    }
                    if (row.RiskDays > 0)
                    {
                        var top = risks.OrderByDescending(r => r.Probability * r.ImpactDays).First();
                        sb.Append($"\n• Open risks add an expected {row.RiskDays:0.#} days (largest: \"{top.Title}\", {top.Probability:P0} likely, {top.ImpactDays} days).");
                        sources.Add($"Risk register: \"{top.Title}\" probability {top.Probability:P0}, impact {top.ImpactDays} days");
                    }
                }
                return new AskResult("answered", sb.ToString(), sources, project.Code, "schedule");
            }
            case "cost":
            {
                var sb = new StringBuilder($"{head}: forecast final cost {M(row.AiCost)} against the approved budget {M(row.Budget)} – {(row.AiOver > 0 ? M(row.AiOver) + " (" + row.AiOverPct.ToString("0.0") + "%) more" : "within budget")}. The PM's own forecast is {M(row.PmCost)}.");
                sb.Append($"\nSo far {M(last.Ac)} has been spent for {M(last.Ev)} of work done (cost efficiency CPI {last.Ev / Math.Max(1, last.Ac):0.00}).");
                sources.Add($"Weekly snapshot {D(last.Week)}: actual cost {M(last.Ac)}, earned value {M(last.Ev)}");
                var over = acts.Where(a => a.ActualCost > 0 && a.PercentComplete > 5).Select(a => (A: a, Ev: a.PlannedCost * a.PercentComplete / 100)).Where(x => x.A.ActualCost > x.Ev * 1.05)
                    .OrderByDescending(x => x.A.ActualCost - x.Ev).Take(3).ToList();
                foreach (var (a, ev) in over)
                {
                    sb.Append($"\n• \"{a.Name}\": spent {M(a.ActualCost)} for {M(ev)} of work ({M(a.ActualCost - ev)} over).");
                    sources.Add($"Activity \"{a.Name}\": planned cost {M(a.PlannedCost)}, {a.PercentComplete:0}% complete, actual cost {M(a.ActualCost)}");
                }
                if (row.RiskCost > 0) sb.Append($"\n• Open risks add an expected {M(row.RiskCost)} to the forecast.");
                return new AskResult("answered", sb.ToString(), sources, project.Code, "cost");
            }
            case "risks":
            {
                var sb = new StringBuilder($"{head}: {risks.Count} open risk(s). Each risk turned into expected impact (probability × impact):");
                foreach (var r in risks.OrderByDescending(r => r.Probability * r.ImpactCost))
                {
                    sb.Append($"\n• {r.Title}: {r.Probability:P0} × ({r.ImpactDays} days, {M(r.ImpactCost)}) = {r.Probability * r.ImpactDays:0.#} days and {M(r.Probability * r.ImpactCost)}.");
                    sources.Add($"Risk register: \"{r.Title}\", owner {r.Owner}, status {r.Status}");
                }
                sb.Append($"\nTotal expected: {row.RiskDays:0.#} days and {M(row.RiskCost)}.");
                return new AskResult("answered", sb.ToString(), sources, project.Code, "risks");
            }
            case "actions":
            {
                var acts2 = db.AiActions.Where(a => a.ProjectId == project.Id).OrderBy(a => a.Decision == "Pending" ? 0 : 1).ToList();
                if (acts2.Count == 0) return new AskResult("answered", $"{head} is on track, so the agent has no corrective action to suggest.", new() { $"AI forecast {row.AiEnd}, {M(row.AiCost)}" }, project.Code, "actions");
                var sb = new StringBuilder($"Suggested actions for {head} (the PM accepts, edits or rejects each one):");
                foreach (var a in acts2)
                {
                    sb.Append($"\n• [{a.Decision}] {a.Title} – saves about {a.SavesDays:0.#} days and {M(a.SavesCost)}.");
                    sources.Add(a.Basis);
                }
                return new AskResult("answered", sb.ToString(), sources, project.Code, "actions");
            }
            default:
            {
                var sb = new StringBuilder($"{head} · {row.Rag}\n• Approved: finish {row.PlannedEnd}, budget {M(row.Budget)}.\n• PM forecast: finish {row.PmEnd}, cost {M(row.PmCost)}.\n• AI forecast: finish {row.AiEnd}, cost {M(row.AiCost)} ({(row.AiDelayDays > 0 ? row.AiDelayDays + " days late" : "on time")}, {(row.AiOver > 0 ? M(row.AiOver) + " over" : "within budget")}).\n• {row.PercentComplete:0}% of the work is done.");
                sources.Add($"Weekly snapshot {D(last.Week)}: planned value {M(last.Pv)}, earned value {M(last.Ev)}, actual cost {M(last.Ac)}");
                return new AskResult("answered", sb.ToString(), sources, project.Code, "status");
            }
        }
    }
}
