using System.Text.RegularExpressions;

namespace Backend.Flms;

public record ChatFact(string Label, string Value, string Source);
public class ChatAnswer
{
    public string Mode { get; set; } = "Rules";   // Rules | LLM (model name)
    public string Status { get; set; } = "ANSWERED";   // ANSWERED | NOT_FOUND | CLARIFY
    public string Answer { get; set; } = "";
    public int? ProjectId { get; set; }
    public string? ProjectCode { get; set; }
    public List<ChatFact> Facts { get; set; } = new();
    public string Notice { get; set; } = "Figures come from the AI forecast and this project's data. They are not approved numbers.";
}

/// <summary>
/// "Why is Project X late?" Answers only from the asking user's tenant and only for projects that user may see.
/// Rule-based and grounded: every sentence is built from stored data, so there is nothing to hallucinate.
/// </summary>
public static class FlmsChat
{
    static readonly HashSet<string> Stop = new() { "what", "which", "show", "about", "project", "projects", "status", "late", "over", "budget", "tell", "this", "that", "with", "have", "from", "when", "will", "finish", "risk", "risks", "cost", "why", "does", "how" };

    public static IEnumerable<Project> Visible(TenantData t, FlmsUser u) =>
        u.Role == "PM" ? t.Projects.Where(p => p.PmId == u.Id) : u.Role == "BUHead" ? t.Projects.Where(p => p.Bu == u.Bu) : t.Projects;

    public static ChatAnswer Answer(TenantData t, FlmsUser u, string message)
    {
        var visible = Visible(t, u).ToList();
        string q = message.ToLowerInvariant();
        var words = Regex.Matches(q, "[a-z0-9\\-]+").Select(m => m.Value).Where(w => w.Length >= 4 && !Stop.Contains(w)).ToHashSet();

        // 1. resolve the project among the projects THIS user can see
        var scored = visible.Select(p => (p, score: q.Contains(p.Code.ToLowerInvariant()) ? 100 : Regex.Matches(p.Name.ToLowerInvariant(), "[a-z0-9]+").Count(m => m.Value.Length >= 4 && words.Contains(m.Value)))).Where(x => x.score > 0).OrderByDescending(x => x.score).ToList();
        bool portfolio = Regex.IsMatch(q, "which|portfolio|all projects|any project|projects|worst|at risk");

        if (scored.Count > 0 && (scored.Count == 1 || scored[0].score > scored[1].score))
            return ForProject(t, scored[0].p, q);
        if (scored.Count > 1)
            return new ChatAnswer { Status = "CLARIFY", Answer = "I found more than one matching project: " + string.Join("; ", scored.Take(4).Select(x => $"{x.p.Name} ({x.p.Code})")) + ". Which one do you mean? Use the project code to be precise." };
        if (portfolio) return Portfolio(t, visible, q);

        return new ChatAnswer
        {
            Status = "NOT_FOUND",
            Answer = "I could not find that project in the data you have access to. Ask using a project name or code, for example \"" + (visible.FirstOrDefault()?.Code ?? "a project code") + "\", or ask which projects are red.",
            Notice = "Nothing was guessed."
        };
    }

    static ChatAnswer Portfolio(TenantData t, List<Project> visible, string q)
    {
        var rows = visible.Select(p => (p, f: t.Forecasts[p.Id])).ToList();
        if (Regex.IsMatch(q, "over budget|cost|budget")) rows = rows.Where(x => x.f.OverrunPct > 0.03).OrderByDescending(x => x.f.OverrunPct).ToList();
        else if (Regex.IsMatch(q, "late|delay|slip|behind")) rows = rows.Where(x => x.f.SlipDays > 7).OrderByDescending(x => x.f.SlipDays).ToList();
        else rows = rows.Where(x => x.f.Rag != "Green").OrderBy(x => x.f.Rag == "Red" ? 0 : 1).ThenByDescending(x => x.f.OverrunPct).ToList();
        var a = new ChatAnswer();
        if (rows.Count == 0) { a.Answer = "None of your projects is outside tolerance in the latest AI forecast."; return a; }
        a.Answer = $"{rows.Count} of your {visible.Count} projects need attention in the latest AI forecast:\n" +
                   string.Join("\n", rows.Select(x => $"- [{x.f.Rag}] {x.p.Name} ({x.p.Code}): {FlmsAgent.Headline(x.p, x.f)}"));
        a.Facts = rows.Select(x => new ChatFact(x.p.Code, x.f.Rag, $"AI forecast {x.f.RunId}")).ToList();
        return a;
    }

    static ChatAnswer ForProject(TenantData t, Project p, string q)
    {
        var f = t.Forecasts[p.Id]; var tasks = t.Tasks[p.Id]; var acts = t.Actions.Where(a => a.ProjectId == p.Id && a.Status is "Proposed" or "Accepted" or "Edited").ToList();
        var a = new ChatAnswer { ProjectId = p.Id, ProjectCode = p.Code };
        var sb = new List<string>();
        bool schedule = Regex.IsMatch(q, "late|delay|slip|behind|finish|complete|date|when|deadline");
        bool cost = Regex.IsMatch(q, "budget|cost|spend|eac|over|money|\\$");
        bool risk = Regex.IsMatch(q, "risk");
        bool todo = Regex.IsMatch(q, "action|fix|recover|what should|what can|suggest|next step");

        if (schedule || (!cost && !risk && !todo))
        {
            if (f.SlipDays <= 3)
                sb.Add($"{p.Name} ({p.Code}) is not late. The AI forecast finish is {f.ForecastEnd:d MMM yyyy} against the planned {p.PlannedEnd:d MMM yyyy}" + (f.SlipDays < 0 ? $" ({-f.SlipDays} days early)." : "."));
            else
            {
                sb.Add($"{p.Name} ({p.Code}) is forecast to finish on {f.ForecastEnd:d MMM yyyy}, {f.SlipDays} days after the planned {p.PlannedEnd:d MMM yyyy}.");
                int n = 0;
                sb.Add($"{++n}. Progress: {f.PercentComplete:P0} complete against {f.PlannedPercent:P0} planned (schedule performance {f.Spi:0.00}).");
                sb.Add($"{++n}. Pace: the project is moving at {f.WeeklyRate:P1} of scope per week; finishing on the planned date needs {f.NeededRate:P1} per week.");
                var behind = tasks.Where(x => x.SlipDays > 0).OrderByDescending(x => x.SlipDays).Take(2).ToList();
                foreach (var b in behind) sb.Add($"{++n}. Task '{b.Name}' is {b.SlipDays} days behind plan ({b.ActualPct:0}% done vs {b.PlannedPct:0}% planned)" + (b.Cause != null ? $", because {b.Cause}." : "."));
                var tr = f.RiskImpacts.OrderByDescending(x => x.ExpectedDays).FirstOrDefault();
                if (tr != null) sb.Add($"{++n}. Open risk '{tr.Title}' adds about {tr.ExpectedDays:0} days in expectation. Risk-adjusted finish: {f.RiskAdjEnd:d MMM yyyy}.");
            }
            a.Facts.Add(new ChatFact("AI forecast finish", f.ForecastEnd.ToString("d MMM yyyy"), $"AI forecast {f.RunId}"));
            a.Facts.Add(new ChatFact("Planned finish (approved)", p.PlannedEnd.ToString("d MMM yyyy"), "Project plan"));
            a.Facts.Add(new ChatFact("Progress vs plan", $"{f.PercentComplete:P0} vs {f.PlannedPercent:P0}", "Weekly actuals"));
        }
        if (cost)
        {
            var w = t.Weeks[p.Id][^1];
            sb.Add($"Cost: {FlmsAgent.M(w.Ac)} spent for {FlmsAgent.M(w.Ev)} of work earned (CPI {f.Cpi:0.00}). The AI forecast final cost is {FlmsAgent.M(f.Eac)} against the approved budget of {FlmsAgent.M(p.Budget)} ({(f.OverrunPct >= 0 ? f.OverrunPct.ToString("P0") + " over" : (-f.OverrunPct).ToString("P0") + " under")}).");
            if (f.RiskAdjEac > f.Eac) sb.Add($"Including open risks, the risk-adjusted forecast is {FlmsAgent.M(f.RiskAdjEac)}.");
            a.Facts.Add(new ChatFact("AI forecast cost", FlmsAgent.M(f.Eac), $"AI forecast {f.RunId}"));
            a.Facts.Add(new ChatFact("Approved budget", FlmsAgent.M(p.Budget), "Project plan"));
        }
        if (risk)
        {
            sb.Add("Open risks, with their likely impact:");
            foreach (var r in f.RiskImpacts) sb.Add($"- {r.Title}: {r.Probability:P0} likely, {r.ImpactDays} days / {FlmsAgent.M(r.ImpactCost)} if it happens (expected {r.ExpectedDays:0} days / {FlmsAgent.M(r.ExpectedCost)}).");
            a.Facts.Add(new ChatFact("Open risks", f.RiskImpacts.Count.ToString(), "Risk register"));
        }
        if (todo || (f.Rag != "Green" && (schedule || cost)))
        {
            if (acts.Count > 0)
            {
                sb.Add("Suggested corrective actions (the PM accepts, edits or rejects each one):");
                foreach (var x in acts.Take(3)) sb.Add($"- {x.Title} [{x.Status}]" + (x.EstDaysSaved > 0 ? $", recovers about {x.EstDaysSaved} days" : ""));
            }
            else if (todo) sb.Add("There are no open corrective actions for this project.");
        }
        a.Answer = string.Join("\n", sb);
        return a;
    }
}
