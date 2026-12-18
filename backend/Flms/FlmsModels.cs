using System.Security.Cryptography;
using System.Text;

namespace Backend.Flms;

public record FlmsUser(int Id, string Name, string Role, int TenantId, string TenantName, string? Bu);   // Role: PM | BUHead | Admin
public record Project(int Id, int TenantId, string Code, string Name, string Bu, int PmId, DateTime Start, DateTime PlannedEnd, double Budget, double ApprovedEac);
public record WeekPoint(DateTime Week, double Pv, double Ev, double Ac);
public record Milestone(int Id, int ProjectId, int Seq, string Name, string Description, DateTime PlannedDate, double CumWeight, int TaskId, string Owner, double BillingPct, List<string> Deliverables);

/// <summary>AI-side milestone forecast, stored apart from the approved milestone plan.</summary>
public record MilestoneForecast(int MilestoneId, int ProjectId, string RunId, string Status, DateTime ForecastDate, DateTime? ActualDate, int SlipDays, string Rag, double PercentToMilestone, string Basis);

public record ProjTask(int Id, int ProjectId, string Name, DateTime PlannedStart, DateTime PlannedEnd, double PlannedPct, double ActualPct, int SlipDays, string? Cause);
public record Risk(int Id, int ProjectId, string Title, double Probability, int ImpactDays, double ImpactCost, string Mitigation, string Status);
public record RiskImpact(int RiskId, string Title, double Probability, double ExpectedDays, double ExpectedCost, int ImpactDays, double ImpactCost);

/// <summary>The AI forecast. Stored apart from approved project numbers and never written back to them.</summary>
public record AiForecast(
    int ProjectId, string RunId, DateTime RunAt, double Eac, DateTime ForecastEnd, double RiskAdjEac, DateTime RiskAdjEnd,
    double Cpi, double Spi, double PercentComplete, double PlannedPercent, double WeeklyRate, double NeededRate,
    string Confidence, string Rag, int SlipDays, double OverrunPct, List<string> Assumptions, List<RiskImpact> RiskImpacts);

public class CorrectiveAction
{
    public int Id { get; set; }
    public int ProjectId { get; set; }
    public string Title { get; set; } = "";
    public string Rationale { get; set; } = "";
    public int EstDaysSaved { get; set; }
    public double EstCostDelta { get; set; }
    public string Status { get; set; } = "Proposed";   // Proposed | Accepted | Edited | Rejected
    public string? EditedText { get; set; }
    public string? DecidedBy { get; set; }
    public DateTime? DecidedAt { get; set; }
    public string RunId { get; set; } = "";
}

public record RagLine(string Code, string Name, string Rag, string Headline);
public record OutboxMail(int Id, string To, string Bu, string Subject, string Body, DateTime At, int Red, int Amber, int Green, List<RagLine> Lines);
public record AuditRow(int Id, DateTime At, int UserId, string UserName, string Action, string Detail);
public record RunInfo(string RunId, DateTime At, string Trigger, int Projects, int Red, int Amber, int Green, long DurationMs, int NewActions, string ChecksumBefore, string ChecksumAfter, bool ApprovedUnchanged);

/// <summary>One tenant's isolated data. Approved data (projects, weekly actuals, tasks, risks) is separate from AI outputs.</summary>
public class TenantData
{
    public int TenantId { get; init; }
    public string Name { get; init; } = "";
    public readonly object Lock = new();

    // ---- approved / system-of-record data (read-only for the agent)
    public List<Project> Projects { get; } = new();
    public Dictionary<int, List<WeekPoint>> Weeks { get; } = new();
    public Dictionary<int, List<ProjTask>> Tasks { get; } = new();
    public Dictionary<int, List<Risk>> Risks { get; } = new();
    public Dictionary<int, List<Milestone>> Milestones { get; } = new();

    // ---- AI output: stored separately
    public Dictionary<int, AiForecast> Forecasts { get; } = new();
    public Dictionary<int, MilestoneForecast> MilestoneForecasts { get; } = new();
    public List<CorrectiveAction> Actions { get; } = new();
    public List<OutboxMail> Outbox { get; } = new();
    public List<AuditRow> Audit { get; } = new();
    public RunInfo? LastRun { get; set; }
    int _action, _mail, _audit;
    public int NextAction() => ++_action;
    public int NextMail() => ++_mail;
    public int NextAudit() => ++_audit;

    /// <summary>Fingerprint of everything approved. If an agent run changed approved data, this would change.</summary>
    public string ApprovedChecksum()
    {
        var sb = new StringBuilder();
        foreach (var p in Projects) sb.Append($"{p.Id}|{p.Budget}|{p.ApprovedEac}|{p.Start:o}|{p.PlannedEnd:o}|{p.PmId};");
        foreach (var (id, w) in Weeks) foreach (var x in w) sb.Append($"{id}|{x.Week:o}|{x.Pv:R}|{x.Ev:R}|{x.Ac:R};");
        foreach (var (id, ts) in Tasks) foreach (var x in ts) sb.Append($"{id}|{x.Name}|{x.PlannedPct:R}|{x.ActualPct:R};");
        foreach (var (id, rs) in Risks) foreach (var x in rs) sb.Append($"{id}|{x.Title}|{x.Probability:R}|{x.ImpactDays}|{x.ImpactCost:R};");
        foreach (var (id, ms) in Milestones) foreach (var x in ms) sb.Append($"{id}|{x.Name}|{x.PlannedDate:o}|{x.CumWeight:R}|{x.BillingPct:R};");
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(sb.ToString())))[..12].ToLowerInvariant();
    }

    public void Log(FlmsUser u, string action, string detail) =>
        Audit.Insert(0, new AuditRow(NextAudit(), DateTime.Now, u.Id, u.Name, action, detail));
}

public static class Rnd { public static double To(double v, int step) => Math.Round(v / step) * step; }
