using Microsoft.AspNetCore.Mvc;

namespace Backend.Flms;

public record ChatRequest(string Message);
public record DecideRequest(string Decision, string? Text);

/// <summary>
/// FLMS agentic AI (18 Dec assignment). X-User-Id stands in for the FLMS login: it fixes the tenant and role.
/// The agent only ever reads the caller's tenant, and AI forecasts are never written into approved project data.
/// </summary>
[ApiController]
[Route("api/flms")]
public class FlmsController(FlmsStore store, FlmsLlm llm) : ControllerBase
{
    FlmsUser? Me => Request.Headers.TryGetValue("X-User-Id", out var v) && int.TryParse(v, out var id) ? store.Users.FirstOrDefault(u => u.Id == id) : null;
    IActionResult Unauth() => Unauthorized(new { error = "Missing or unknown X-User-Id." });

    [HttpGet("users")]
    public IEnumerable<object> Users() => store.Users.Select(u => new { u.Id, u.Name, u.Role, u.TenantName, u.Bu });

    [HttpGet("me")]
    public IActionResult MeInfo()
    {
        var u = Me; if (u == null) return Unauth();
        var t = store.Tenant(u.TenantId); var vis = FlmsChat.Visible(t, u).ToList();
        var sample = vis.FirstOrDefault(p => t.Forecasts[p.Id].Rag != "Green") ?? vis.FirstOrDefault();
        var q = new List<string> { "Which projects are red?", "Which projects are forecast to run over budget?" };
        if (sample != null) { q.Insert(0, $"Why is {sample.Name} late?"); q.Add($"What are the risks on {sample.Code}?"); q.Add($"What should we do about {sample.Code}?"); }
        return Ok(new
        {
            user = new { u.Id, u.Name, u.Role, u.Bu }, tenant = u.TenantName, projects = vis.Count, today = store.Today.ToString("yyyy-MM-dd"),
            canRunAgent = u.Role == "Admin", canSendSummary = u.Role != "PM",
            lastRun = t.LastRun, suggestedQuestions = q
        });
    }

    [HttpGet("projects")]
    public IActionResult Projects()
    {
        var u = Me; if (u == null) return Unauth();
        var t = store.Tenant(u.TenantId);
        return Ok(FlmsChat.Visible(t, u).Select(p => Row(t, p)).OrderBy(x => x.Rank).ThenBy(x => x.Code).Select(x => x.Item));
    }

    (int Rank, string Code, object Item) Row(TenantData t, Project p)
    {
        var f = t.Forecasts[p.Id]; var pm = store.Users.First(x => x.Id == p.PmId);
        int rank = f.Rag == "Red" ? 0 : f.Rag == "Amber" ? 1 : 2;
        return (rank, p.Code, new
        {
            p.Id, p.Code, p.Name, p.Bu, pm = pm.Name,
            approved = new { budget = p.Budget, eac = p.ApprovedEac, plannedEnd = p.PlannedEnd.ToString("yyyy-MM-dd") },
            ai = new { eac = f.Eac, forecastEnd = f.ForecastEnd.ToString("yyyy-MM-dd"), riskAdjEac = f.RiskAdjEac, riskAdjEnd = f.RiskAdjEnd.ToString("yyyy-MM-dd"), f.Rag, f.Confidence, f.Cpi, f.Spi, f.SlipDays, f.OverrunPct, f.RunId, isApproved = false },
            openActions = t.Actions.Count(a => a.ProjectId == p.Id && a.Status == "Proposed")
        });
    }

    [HttpGet("projects/{id:int}")]
    public IActionResult Project(int id)
    {
        var u = Me; if (u == null) return Unauth();
        var t = store.Tenant(u.TenantId);
        var p = FlmsChat.Visible(t, u).FirstOrDefault(x => x.Id == id);
        if (p == null) return NotFound(new { error = "Project not found." });   // same answer for "missing" and "not yours"
        var pm = store.Users.First(x => x.Id == p.PmId);
        return Ok(new
        {
            project = new { p.Id, p.Code, p.Name, p.Bu, pm = pm.Name, pmId = p.PmId, p.Budget, p.ApprovedEac, start = p.Start.ToString("yyyy-MM-dd"), plannedEnd = p.PlannedEnd.ToString("yyyy-MM-dd") },
            forecast = t.Forecasts[p.Id],
            weeks = t.Weeks[p.Id].Select(w => new { date = w.Week.ToString("yyyy-MM-dd"), w.Pv, w.Ev, w.Ac }),
            tasks = t.Tasks[p.Id], risks = t.Risks[p.Id],
            milestones = t.Milestones[p.Id].Select(m => MsRow(t, m, p)),
            actions = t.Actions.Where(a => a.ProjectId == p.Id).OrderBy(a => a.Id),
            canDecide = u.Role == "PM" && p.PmId == u.Id
        });
    }

    static string D(DateTime d) => d.ToString("yyyy-MM-dd");

    static object MsRow(TenantData t, Milestone m, Project p)
    {
        var f = t.MilestoneForecasts[m.Id];
        return new
        {
            m.Id, projectId = p.Id, projectCode = p.Code, projectName = p.Name, m.Seq, m.Name, m.Owner,
            plannedDate = D(m.PlannedDate), forecastDate = D(f.ForecastDate), actualDate = f.ActualDate.HasValue ? D(f.ActualDate.Value) : null,
            f.Status, f.SlipDays, f.Rag, percent = f.PercentToMilestone, billingPct = m.BillingPct, billing = Rnd.To(p.Budget * m.BillingPct, 100)
        };
    }

    [HttpGet("milestones")]
    public IActionResult Milestones()
    {
        var u = Me; if (u == null) return Unauth();
        var t = store.Tenant(u.TenantId);
        var rows = FlmsChat.Visible(t, u).SelectMany(p => t.Milestones[p.Id].Select(m => MsRow(t, m, p))).ToList();
        return Ok(rows);
    }

    [HttpGet("milestones/{id:int}")]
    public IActionResult MilestoneDetail(int id)
    {
        var u = Me; if (u == null) return Unauth();
        var t = store.Tenant(u.TenantId);
        var visible = FlmsChat.Visible(t, u).ToList();
        var m = visible.SelectMany(p => t.Milestones[p.Id]).FirstOrDefault(x => x.Id == id);
        if (m == null) return NotFound(new { error = "Milestone not found." });   // same answer for missing and not yours
        var p = visible.First(x => x.Id == m.ProjectId);
        var f = t.MilestoneForecasts[m.Id]; var all = t.Milestones[p.Id]; var tasks = t.Tasks[p.Id];
        var task = tasks.First(x => x.Id == m.TaskId);
        int n = m.Deliverables.Count;
        var deliverables = m.Deliverables.Select((d, i) => new { name = d, done = f.Status == "Completed" || task.ActualPct >= (i + 1) * 100.0 / n - 0.5 }).ToList();
        var prev = m.Seq > 1 ? all[m.Seq - 2] : null; var next = m.Seq < all.Count ? all[m.Seq] : null;
        var behind = tasks.Take(m.Seq).Where(x => x.SlipDays > 0).Select(x => new { task = x.Name, x.SlipDays, x.Cause, x.PlannedPct, x.ActualPct });
        var fc = t.Forecasts[p.Id];
        return Ok(new
        {
            milestone = MsRow(t, m, p), m.Description,
            approved = new { plannedDate = D(m.PlannedDate), billingPct = m.BillingPct, billing = Rnd.To(p.Budget * m.BillingPct, 100), owner = m.Owner },
            ai = new { f.RunId, forecastDate = D(f.ForecastDate), f.Status, f.SlipDays, f.Rag, percent = f.PercentToMilestone, basis = f.Basis, isApproved = false },
            task = new { task.Name, task.PlannedPct, task.ActualPct, task.SlipDays, task.Cause, plannedStart = D(task.PlannedStart), plannedEnd = D(task.PlannedEnd) },
            deliverables,
            previous = prev == null ? null : new { prev.Id, prev.Name, forecastDate = D(t.MilestoneForecasts[prev.Id].ForecastDate), status = t.MilestoneForecasts[prev.Id].Status },
            next = next == null ? null : new { next.Id, next.Name, forecastDate = D(t.MilestoneForecasts[next.Id].ForecastDate), plannedDate = D(next.PlannedDate) },
            delayedBy = behind,
            risks = fc.RiskImpacts.OrderByDescending(r => r.ExpectedDays).Take(3),
            billingNote = f.Status == "Completed" ? "Billable now: this milestone is complete." : $"Becomes billable when the milestone completes, forecast {D(f.ForecastDate)}.",
            actions = t.Actions.Where(a => a.ProjectId == p.Id && a.Status != "Rejected").OrderBy(a => a.Id),
            project = new { p.Id, p.Code, p.Name, p.Bu, plannedEnd = D(p.PlannedEnd), forecastEnd = D(fc.ForecastEnd) }
        });
    }

    /// <summary>The nightly run, on demand. Admin only. Reports whether approved data was left untouched.</summary>
    [HttpPost("agent/run")]
    public IActionResult Run()
    {
        var u = Me; if (u == null) return Unauth();
        if (u.Role != "Admin") return StatusCode(403, new { error = "Only an admin can trigger a full agent run. It also runs automatically every night." });
        return Ok(FlmsAgent.Run(store.Tenant(u.TenantId), store.Today, "Manual (" + u.Name + ")", u));
    }

    [HttpGet("actions")]
    public IActionResult Actions()
    {
        var u = Me; if (u == null) return Unauth();
        var t = store.Tenant(u.TenantId); var ids = FlmsChat.Visible(t, u).Select(p => p.Id).ToHashSet();
        return Ok(t.Actions.Where(a => ids.Contains(a.ProjectId)).OrderBy(a => a.Status == "Proposed" ? 0 : 1).ThenBy(a => a.ProjectId).Select(a =>
        {
            var p = t.Projects.First(x => x.Id == a.ProjectId);
            return new { a.Id, a.ProjectId, projectCode = p.Code, projectName = p.Name, rag = t.Forecasts[p.Id].Rag, a.Title, a.Rationale, a.EstDaysSaved, a.EstCostDelta, a.Status, a.EditedText, a.DecidedBy, a.DecidedAt, canDecide = u.Role == "PM" && p.PmId == u.Id };
        }));
    }

    /// <summary>Accept, edit or reject a suggestion. Only the project's PM decides. Approved numbers are never touched.</summary>
    [HttpPost("actions/{id:int}/decide")]
    public IActionResult Decide(int id, [FromBody] DecideRequest req)
    {
        var u = Me; if (u == null) return Unauth();
        var t = store.Tenant(u.TenantId);
        var a = t.Actions.FirstOrDefault(x => x.Id == id);
        var p = a == null ? null : t.Projects.First(x => x.Id == a.ProjectId);
        if (a == null || p == null || !FlmsChat.Visible(t, u).Any(x => x.Id == p.Id)) return NotFound(new { error = "Action not found." });
        if (u.Role != "PM" || p.PmId != u.Id) return StatusCode(403, new { error = "Only the project manager decides on corrective actions." });
        var d = (req.Decision ?? "").ToLowerInvariant();
        if (d is not ("accept" or "edit" or "reject")) return BadRequest(new { error = "Decision must be accept, edit or reject." });
        if (d == "edit" && string.IsNullOrWhiteSpace(req.Text)) return BadRequest(new { error = "Enter the edited action text." });
        lock (t.Lock)
        {
            a.Status = d == "accept" ? "Accepted" : d == "edit" ? "Edited" : "Rejected";
            a.EditedText = d == "edit" ? req.Text!.Trim() : null; a.DecidedBy = u.Name; a.DecidedAt = DateTime.Now;
            t.Log(u, "ACTION_" + a.Status.ToUpperInvariant(), $"{p.Code}: {a.Title}" + (a.EditedText != null ? $" -> {a.EditedText}" : ""));
        }
        return Ok(a);
    }

    [HttpGet("summaries")]
    public IActionResult Summaries()
    {
        var u = Me; if (u == null) return Unauth();
        var t = store.Tenant(u.TenantId);
        var mails = u.Role == "PM" ? new List<OutboxMail>() : t.Outbox.Where(m => u.Role == "Admin" || m.Bu == u.Bu).OrderByDescending(m => m.At).ToList();
        return Ok(new { canSend = u.Role != "PM", note = u.Role == "PM" ? "Weekly summaries go to BU heads, not project managers." : null, mails });
    }

    /// <summary>Builds and "sends" this week's red/amber summary. Delivery is simulated: it lands in the outbox, no real email.</summary>
    [HttpPost("summaries/send")]
    public IActionResult SendSummaries()
    {
        var u = Me; if (u == null) return Unauth();
        if (u.Role == "PM") return StatusCode(403, new { error = "Only BU heads and admins send weekly summaries." });
        var t = store.Tenant(u.TenantId);
        var made = FlmsAgent.WeeklySummaries(t, store.Users, store.Today, u.Role == "BUHead" ? u.Bu : null);
        lock (t.Lock)
        {
            foreach (var m in made) { t.Outbox.RemoveAll(x => x.Bu == m.Bu && x.At.Date == m.At.Date); t.Outbox.Add(m); }
            t.Log(u, "SUMMARY_SENT", $"{made.Count} BU summary(ies): {string.Join(", ", made.Select(m => m.Bu))}");
        }
        return Ok(made);
    }

    [HttpPost("chat")]
    public async Task<IActionResult> Chat([FromBody] ChatRequest req, CancellationToken ct)
    {
        var u = Me; if (u == null) return Unauth();
        if (string.IsNullOrWhiteSpace(req.Message)) return BadRequest(new { error = "Ask a question." });
        var t = store.Tenant(u.TenantId);
        var res = FlmsChat.Answer(t, u, req.Message.Trim());
        if (llm.Enabled && res.Status == "ANSWERED")
        {
            var grounded = res.Answer + "\n" + string.Join("\n", res.Facts.Select(f => $"{f.Label}: {f.Value} ({f.Source})"));
            var text = await llm.ExplainAsync(req.Message.Trim(), grounded, ct);
            if (text != null) { res.Answer = text; res.Mode = "LLM " + llm.Model; }
        }
        lock (t.Lock) t.Log(u, "CHAT", $"{res.Status} [{res.Mode}]: {req.Message.Trim()}");
        return Ok(res);
    }

    [HttpGet("audit")]
    public IActionResult Audit()
    {
        var u = Me; if (u == null) return Unauth();
        var t = store.Tenant(u.TenantId);
        return Ok(t.Audit.Where(a => u.Role == "Admin" || a.UserId == u.Id).Take(40));
    }
}
