namespace Backend.Flms;

// =================================================================== per-tenant database (each client organisation has its OWN file)
// "Source" tables = approved / system-of-record data. The agent only READS them.
// "AI" tables      = the only tables the agent ever WRITES (forecasts and suggested actions), kept apart from approved numbers.

public class FProject
{
    public int Id { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public string BusinessUnit { get; set; } = "";
    public string ProjectManager { get; set; } = "";
    public DateOnly PlannedStart { get; set; }
    public DateOnly PlannedEnd { get; set; }
    public double ApprovedBudget { get; set; }
    /// <summary>Active | Closed</summary>
    public string Status { get; set; } = "Active";
    public DateOnly? ActualEnd { get; set; }
    public double? FinalCost { get; set; }
}

public class FMilestone
{
    public int Id { get; set; }
    public int ProjectId { get; set; }
    public string Name { get; set; } = "";
    public DateOnly PlannedStart { get; set; }
    public DateOnly PlannedEnd { get; set; }
}

public class FActivity
{
    public int Id { get; set; }
    public int ProjectId { get; set; }
    public int MilestoneId { get; set; }
    public string Name { get; set; } = "";
    public DateOnly PlannedStart { get; set; }
    public DateOnly PlannedEnd { get; set; }
    public double PlannedCost { get; set; }
    public bool Critical { get; set; }
    /// <summary>0-100, reported progress as of the data date</summary>
    public double PercentComplete { get; set; }
    public double ActualCost { get; set; }
}

public class FRisk
{
    public int Id { get; set; }
    public int ProjectId { get; set; }
    public string Title { get; set; } = "";
    public double Probability { get; set; }
    public int ImpactDays { get; set; }
    public double ImpactCost { get; set; }
    public string Owner { get; set; } = "";
    public string Status { get; set; } = "Open";
}

/// <summary>Weekly cumulative planned value (PV), earned value (EV) and actual cost (AC) of a project.</summary>
public class FSnapshot
{
    public int Id { get; set; }
    public int ProjectId { get; set; }
    public DateOnly Week { get; set; }
    public double Pv { get; set; }
    public double Ev { get; set; }
    public double Ac { get; set; }
}

/// <summary>The PM's own (manual, Excel-style) forecast. Source data: the agent never edits it.</summary>
public class FPmForecast
{
    public int Id { get; set; }
    public int ProjectId { get; set; }
    public DateOnly AsOf { get; set; }
    public DateOnly ForecastEnd { get; set; }
    public double ForecastCost { get; set; }
    public string Note { get; set; } = "";
}

// ------------------------------------------------------------------- written by the agent only
public class FAiForecast
{
    public int Id { get; set; }
    public int ProjectId { get; set; }
    public DateTime RunAt { get; set; }
    public DateOnly AsOf { get; set; }
    public DateOnly BaseEnd { get; set; }
    public double BaseCost { get; set; }
    public double RiskDays { get; set; }
    public double RiskCost { get; set; }
    public DateOnly ForecastEnd { get; set; }
    public double ForecastCost { get; set; }
    public double Cpi { get; set; }
    public double Spi { get; set; }
    public string Rag { get; set; } = "Green";
    public string AssumptionsJson { get; set; } = "[]";
}

public class FAiAction
{
    public int Id { get; set; }
    public int ProjectId { get; set; }
    public DateTime RunAt { get; set; }
    public string Title { get; set; } = "";
    public string Detail { get; set; } = "";
    public string Basis { get; set; } = "";
    public double SavesDays { get; set; }
    public double SavesCost { get; set; }
    /// <summary>Pending | Accepted | Edited | Rejected - decided by the PM</summary>
    public string Decision { get; set; } = "Pending";
    public string? EditedText { get; set; }
    public string? DecidedBy { get; set; }
    public DateTime? DecidedAt { get; set; }
}

// =================================================================== identities (demo sign-in)
public record FlmsUser(string Id, string Name, string Role, string Tenant, string? BusinessUnit, string? ManagerName, string Scope);
public record FlmsUserDto(string Id, string Name, string Role, string Tenant, string TenantName, string DbFile, string Scope);

// =================================================================== API shapes
public record PortfolioRow(
    string Code, string Name, string Bu, string Pm, string Status, string PlannedStart, string PlannedEnd, double Budget, double ActualCost, double PercentComplete,
    string PmEnd, double PmCost, string PmAsOf, string PmNote,
    string AiEnd, double AiCost, string AiBaseEnd, double AiBaseCost, double RiskDays, double RiskCost, double Cpi, double Spi, string Rag, string AiRunAt,
    int PmDelayDays, double PmOver, int AiDelayDays, double AiOver, double AiOverPct, int GapEndDays, double GapCost);

public record ActivityRow(string Milestone, string Name, string PlannedStart, string PlannedEnd, bool Critical, double PlannedPct, double ActualPct, double PlannedCost, double ActualCost, double Cpi, bool Behind);
public record RiskRow(string Title, string Owner, double Probability, int ImpactDays, double ImpactCost, double ExpectedDays, double ExpectedCost, string Status);
public record CurvePoint(string Week, double? Pv, double? Ev, double? Ac, double? AiForecast, double? PmForecast);
public record ActionRow(int Id, string Title, string Detail, string Basis, double SavesDays, double SavesCost, string Decision, string? EditedText, string? DecidedBy);
public record ForecastHistoryRow(string RunAt, string End, double Cost);

public record ProjectDetail(
    PortfolioRow Row, List<ActivityRow> Activities, List<RiskRow> Risks, List<CurvePoint> Curve, List<string> Assumptions,
    List<ActionRow> Actions, List<ForecastHistoryRow> History, bool CanDecide, string AsOf);

public record RunResult(int Projects, int AiForecastsWritten, int ActionsWritten, long Milliseconds, string ApprovedBefore, string ApprovedAfter, bool ApprovedUnchanged, string RunAt, string Tenant, string DbFile);

public record SummaryProject(string Code, string Name, string Pm, string Rag, int DelayDays, double OverPct, string Reason);
public record SummaryBu(string Bu, int Green, int Amber, int Red, List<SummaryProject> Attention);
public record WeeklySummary(string AsOf, string Audience, List<SummaryBu> Bus);

public record AskRequest(string UserId, string Question, string? ProjectCode);
public record AskResult(string Status, string Answer, List<string> Sources, string? ProjectCode, string Intent);

public record BacktestRow(string Code, string Name, string EvalDate, string PlannedEnd, string ActualEnd, double Budget, double ActualCost,
    string PmEnd, double PmCost, string AiEnd, double AiCost, int PmDaysError, int AiDaysError, double PmCostErrorPct, double AiCostErrorPct);
public record BacktestResult(List<BacktestRow> Rows, double PmCostMape, double AiCostMape, double PmDaysMae, double AiDaysMae);

public record TableInfo(string Name, string Kind, int Rows);
public record SafetyInfo(string Tenant, string TenantName, string DbFile, List<TableInfo> Tables, string ApprovedChecksum, RunResult? LastRun, List<string> OtherTenantSampleCodes);

public record DecisionRequest(string UserId, string Decision, string? EditedText);
