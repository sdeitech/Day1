using System.Globalization;

namespace Backend.Flms;

public sealed record FcResult(
    DateOnly BaseEnd, double BaseCost, double CpiCum, double CpiRecent, double Cpi, double SpiCum, double SpiRecent, double Spi,
    double RiskDays, double RiskCost, DateOnly End, double Cost, List<string> Assumptions);

/// <summary>
/// The agent's forecasting logic: earned value management on the weekly history.
/// The SAME logic runs on every project, and every assumption is written out in the result (nothing depends on one PM's judgement).
///   CPI (cost efficiency)  = earned value / actual cost       -> final cost  = AC + (BAC - EV) / CPI
///   SPI (schedule speed)   = earned value / planned value     -> finish date = start + planned duration / SPI
/// Both indices blend the whole history with the last 4 weeks, so a recent slide is not hidden. Open risks add probability x impact.
/// </summary>
public static class FlmsForecaster
{
    static readonly CultureInfo Ci = CultureInfo.InvariantCulture;
    static double Clamp(double v, double lo = 0.4, double hi = 1.6) => Math.Max(lo, Math.Min(hi, v));
    public static string Money(double v) => (v < 0 ? "-$" : "$") + Math.Abs(Math.Round(v)).ToString("N0", Ci);

    public static FcResult Forecast(DateOnly start, DateOnly plannedEnd, double bac, IReadOnlyList<FSnapshot> snaps, IReadOnlyList<FRisk> risks, DateOnly asOf)
    {
        var s = snaps.Where(x => x.Week <= asOf).OrderBy(x => x.Week).ToList();
        if (s.Count == 0) return new FcResult(plannedEnd, bac, 1, 1, 1, 1, 1, 1, 0, 0, plannedEnd, bac, new() { "No progress history yet: the plan is used as the forecast." });
        var last = s[^1]; var prev = s[Math.Max(0, s.Count - 5)];
        var pd = plannedEnd.DayNumber - start.DayNumber + 1;

        double cpiCum = last.Ac > 0 ? last.Ev / last.Ac : 1;
        var dAc = last.Ac - prev.Ac; var dEv = last.Ev - prev.Ev;
        double cpiRecent = dAc > 0.01 * bac ? dEv / dAc : cpiCum;   // a tiny window is just noise
        double spiCum = last.Pv > 0 ? last.Ev / last.Pv : 1;
        var dPv = last.Pv - prev.Pv;
        double spiRecent = dPv > 0.02 * bac ? dEv / dPv : spiCum;
        cpiCum = Clamp(cpiCum); cpiRecent = Clamp(cpiRecent); spiCum = Clamp(spiCum); spiRecent = Clamp(spiRecent);
        var cpi = 0.5 * cpiCum + 0.5 * cpiRecent; var spi = 0.5 * spiCum + 0.5 * spiRecent;

        var complete = last.Ev >= 0.9995 * bac;
        var eac = complete ? last.Ac : last.Ac + (bac - last.Ev) / cpi;
        var baseEnd = start.AddDays((int)Math.Round(pd / spi) - 1);
        if (!complete && baseEnd < asOf.AddDays(7)) baseEnd = asOf.AddDays(7);

        var open = risks.Where(r => r.Status != "Closed").ToList();
        var riskDays = open.Sum(r => r.Probability * r.ImpactDays); var riskCost = open.Sum(r => r.Probability * r.ImpactCost);
        var end = baseEnd.AddDays((int)Math.Round(riskDays)); var cost = eac + riskCost;

        var notes = new List<string>
        {
            "Method: earned value on the weekly history. Progress and cost come from the project records, which the agent only reads.",
            $"Cost efficiency (CPI) = 0.5 × whole project ({cpiCum:0.00}) + 0.5 × last 4 weeks ({cpiRecent:0.00}) = {cpi:0.00}.",
            $"Schedule speed (SPI) = 0.5 × whole project ({spiCum:0.00}) + 0.5 × last 4 weeks ({spiRecent:0.00}) = {spi:0.00}.",
            $"Final cost = actual {Money(last.Ac)} + remaining work {Money(bac - last.Ev)} ÷ CPI {cpi:0.00} = {Money(eac)}.",
            $"Finish date = start + planned duration ({pd} days) ÷ SPI {spi:0.00} = {baseEnd:yyyy-MM-dd}.",
            $"Open risks add probability × impact: {riskDays:0.#} days and {Money(riskCost)}. Treated as additive (no overlap between risks).",
            "No scope change, and the crew and productivity of recent weeks continue.",
        };
        return new FcResult(baseEnd, Math.Round(eac), cpiCum, cpiRecent, cpi, spiCum, spiRecent, spi, Math.Round(riskDays, 1), Math.Round(riskCost), end, Math.Round(cost), notes);
    }

    /// <summary>Red / amber / green from the AI forecast against the approved plan.</summary>
    public static string Rag(int delayDays, double overPct) => overPct > 0.10 || delayDays > 30 ? "Red" : overPct > 0.03 || delayDays > 7 ? "Amber" : "Green";

    public static double PlannedPct(FActivity a, DateOnly asOf) =>
        Math.Max(0, Math.Min(1, (asOf.DayNumber - a.PlannedStart.DayNumber) / (double)Math.Max(1, a.PlannedEnd.DayNumber - a.PlannedStart.DayNumber + 1))) * 100;

    /// <summary>Suggested corrective actions - each one tied to the data it comes from, with its likely effect in days and dollars.</summary>
    public static List<FAiAction> Actions(FProject p, IReadOnlyList<FActivity> acts, IReadOnlyList<FRisk> risks, FcResult fc, DateOnly asOf, DateTime runAt)
    {
        var list = new List<FAiAction>();
        var delay = fc.End.DayNumber - p.PlannedEnd.DayNumber; var over = fc.Cost - p.ApprovedBudget;
        if (delay <= 7 && over <= p.ApprovedBudget * 0.03) return list;   // on track: nothing to suggest

        // 1) cost: the activity burning money fastest against the work it has delivered
        var costly = acts.Where(a => a.PercentComplete > 5 && a.PercentComplete < 100 && a.ActualCost > 0)
            .Select(a => (A: a, Ev: a.PlannedCost * a.PercentComplete / 100, Cpi: a.PlannedCost * a.PercentComplete / 100 / a.ActualCost))
            .Where(x => x.Cpi < 0.95).OrderBy(x => x.Cpi).FirstOrDefault();
        if (costly.A != null && over > 0)
        {
            var projected = (costly.A.ActualCost - costly.Ev) + (costly.A.PlannedCost - costly.Ev) * (1 / costly.Cpi - 1);
            list.Add(new FAiAction
            {
                ProjectId = p.Id, RunAt = runAt, Title = $"Review the cost of \"{costly.A.Name}\"",
                Detail = $"Spent {Money(costly.A.ActualCost)} for {Money(costly.Ev)} of work (CPI {costly.Cpi:0.00}). Re-check quantities and subcontract rates before the remaining {Money(costly.A.PlannedCost - costly.Ev)} is committed.",
                Basis = $"Activity \"{costly.A.Name}\": planned cost {Money(costly.A.PlannedCost)}, {costly.A.PercentComplete:0}% complete, actual cost {Money(costly.A.ActualCost)}.",
                SavesDays = 0, SavesCost = Math.Round(0.30 * Math.Max(0, projected) / 1000) * 1000,
            });
        }

        // 2) schedule: the critical activity furthest behind its plan
        var late = acts.Where(a => a.PercentComplete < 100)
            .Select(a => (A: a, Plan: PlannedPct(a, asOf)))
            .Where(x => x.Plan - x.A.PercentComplete > 8 && x.Plan > 0).OrderByDescending(x => (x.Plan - x.A.PercentComplete) * (x.A.Critical ? 2 : 1)).FirstOrDefault();
        if (late.A != null && delay > 7)
        {
            var spiA = Math.Max(0.3, late.A.PercentComplete / Math.Max(1, late.Plan));
            var remainingDays = (late.A.PlannedEnd.DayNumber - asOf.DayNumber) * 1.0;
            var slip = Math.Max(5, Math.Max(0, remainingDays) * (1 / spiA - 1) + (late.Plan - late.A.PercentComplete) / 100 * (late.A.PlannedEnd.DayNumber - late.A.PlannedStart.DayNumber));
            list.Add(new FAiAction
            {
                ProjectId = p.Id, RunAt = runAt, Title = $"Add capacity to {(late.A.Critical ? "critical activity " : "")}\"{late.A.Name}\"",
                Detail = $"Planned {late.Plan:0}% done by now, reported {late.A.PercentComplete:0}%. A second crew or extended shifts could win back part of the slip.",
                Basis = $"Activity \"{late.A.Name}\" ({(late.A.Critical ? "critical" : "non-critical")}): planned {late.Plan:0}%, actual {late.A.PercentComplete:0}%.",
                SavesDays = Math.Round(0.35 * slip), SavesCost = -Math.Round(0.05 * late.A.PlannedCost / 1000) * 1000,   // extra crew costs a little
            });
        }

        // 3) risk: the open risk with the biggest expected impact
        var top = risks.Where(r => r.Status != "Closed").OrderByDescending(r => r.Probability * (r.ImpactDays * 10000 + r.ImpactCost / 10)).FirstOrDefault();
        if (top != null)
            list.Add(new FAiAction
            {
                ProjectId = p.Id, RunAt = runAt, Title = $"Start mitigation for risk \"{top.Title}\"",
                Detail = $"{top.Probability:P0} likely, impact {top.ImpactDays} days and {Money(top.ImpactCost)} (expected {top.Probability * top.ImpactDays:0.#} days, {Money(top.Probability * top.ImpactCost)}). An early decision halves the expected impact.",
                Basis = $"Risk register: \"{top.Title}\", owner {top.Owner}, status {top.Status}.",
                SavesDays = Math.Round(0.5 * top.Probability * top.ImpactDays, 1), SavesCost = Math.Round(0.5 * top.Probability * top.ImpactCost / 1000) * 1000,
            });

        // 4) portfolio rule: a red project should not take on new commitments blindly
        if (Rag(delay, over / p.ApprovedBudget) == "Red")
            list.Add(new FAiAction
            {
                ProjectId = p.Id, RunAt = runAt, Title = "Hold non-critical spend until the next review",
                Detail = $"The forecast is {Money(over)} over the approved budget. Pause purchases that are not on the critical path and ask the BU head to confirm.",
                Basis = $"AI forecast {Money(fc.Cost)} vs approved {Money(p.ApprovedBudget)}.",
                SavesDays = 0, SavesCost = Math.Round(0.10 * Math.Max(0, over) / 1000) * 1000,
            });
        return list;
    }
}
