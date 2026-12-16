using System.Globalization;

namespace Backend.Forecast;

public sealed record DayAgg(double? Hr, double? Sbp, double? Spo2, double? MinSpo2, double? MaxSbp, bool Risk, string Device);

public sealed class HssContext
{
    public required HssResult Result { get; init; }
    public required Dictionary<string, SortedDictionary<DateOnly, DayAgg>> Daily { get; init; }
}

/// <summary>
/// HSS - remote patient monitoring. Every evening: use today's readings (and the patient's own recent history) to predict
/// the label risk_next_day (1 = any reading tomorrow has SpO2 below the limit or systolic BP at/above the limit).
/// Steps: clean -> daily features from the PAST only -> split by date -> baseline -> models -> counts of right/wrong flags.
/// </summary>
public static class HssPipeline
{
    public static readonly string[] FeatureNames =
    {
        "hr_today", "sbp_today", "spo2_today", "hr_avg7", "sbp_avg7", "spo2_avg7",
        "hr_change", "sbp_change", "spo2_change", "spo2_min_today", "sbp_max_today", "risk_today", "age",
    };

    static readonly DateOnly TrainTo = new(2026, 10, 29), TestFrom = new(2026, 10, 31);

    sealed record Sample(string Patient, DateOnly Date, double[] X, int Y, int Baseline);

    public static HssContext Run(List<HssRaw> raw, double spo2Limit, double sbpLimit)
    {
        var gaps = new List<GapRow>();

        // ---------------------------------------------------------------- 1. clean (and write every gap down)
        var seen = new HashSet<(string, DateTime, string)>();
        var dedup = new List<HssRaw>();
        foreach (var r in raw) if (seen.Add((r.PatientId, r.Time, r.DeviceId))) dedup.Add(r);
        gaps.Add(new("Duplicate readings (same patient, time and device)", raw.Count - dedup.Count, "Removed the extra copy"));

        var missed = dedup.Count(r => r.HeartRate == null && r.SystolicBp == null && r.Spo2 == null);
        gaps.Add(new("Missed readings (device sent blank values)", missed, "Left blank and counted - never assumed normal"));

        int impossible = 0;
        double? Ok(double? v, double lo, double hi) { if (v is double d && (d < lo || d > hi)) { impossible++; return null; } return v; }
        var clean = dedup.Select(r => r with { HeartRate = Ok(r.HeartRate, 25, 250), SystolicBp = Ok(r.SystolicBp, 60, 260), Spo2 = Ok(r.Spo2, 50, 100) }).ToList();
        gaps.Add(new("Impossible values (SpO2 outside 50-100, heart rate outside 25-250, systolic BP outside 60-260)", impossible, "Treated as missing so they cannot distort averages"));

        var deviceNotes = new List<string>();
        foreach (var g in clean.GroupBy(r => r.PatientId))
        {
            var devs = g.OrderBy(r => r.Time).Select(r => r.DeviceId).Distinct().ToList();
            if (devs.Count > 1) deviceNotes.Add($"{g.Key} on {g.OrderBy(r => r.Time).First(r => r.DeviceId != devs[0]).Time:yyyy-MM-dd}");
        }
        gaps.Add(new("Device replaced (a jump may come from the device, not the patient)", deviceNotes.Count,
            "Date noted - compare before/after: " + string.Join(", ", deviceNotes.Take(6)) + (deviceNotes.Count > 6 ? ", …" : "")));

        // ---------------------------------------------------------------- 2. one row per patient per day
        var daily = new Dictionary<string, SortedDictionary<DateOnly, DayAgg>>();
        foreach (var pg in clean.GroupBy(r => r.PatientId))
        {
            var days = new SortedDictionary<DateOnly, DayAgg>();
            foreach (var dg in pg.GroupBy(r => DateOnly.FromDateTime(r.Time)))
            {
                var hr = dg.Where(r => r.HeartRate != null).Select(r => r.HeartRate!.Value).ToList();
                var sbp = dg.Where(r => r.SystolicBp != null).Select(r => r.SystolicBp!.Value).ToList();
                var sp = dg.Where(r => r.Spo2 != null).Select(r => r.Spo2!.Value).ToList();
                if (hr.Count == 0 && sbp.Count == 0 && sp.Count == 0) continue;
                var risk = sp.Any(v => v < spo2Limit) || sbp.Any(v => v >= sbpLimit);
                days[dg.Key] = new DayAgg(hr.Count > 0 ? hr.Average() : null, sbp.Count > 0 ? sbp.Average() : null, sp.Count > 0 ? sp.Average() : null,
                    sp.Count > 0 ? sp.Min() : null, sbp.Count > 0 ? sbp.Max() : null, risk, dg.OrderBy(r => r.Time).Last().DeviceId);
            }
            daily[pg.Key] = days;
        }
        var patients = daily.Keys.OrderBy(k => k).ToList();
        var from = daily.Values.Min(d => d.Keys.Min()); var to = daily.Values.Max(d => d.Keys.Max());
        var expectedDays = patients.Count * (to.DayNumber - from.DayNumber + 1);
        var haveDays = daily.Values.Sum(d => d.Count);
        gaps.Add(new("Patient-days with no usable reading (silence does not mean the patient is well)", expectedDays - haveDays, "Left blank and counted; these days cannot be used for a prediction"));

        // ---------------------------------------------------------------- 3. features from the past only
        var samples = new List<Sample>(); int noNext = 0, shortHist = 0;
        var ci = CultureInfo.InvariantCulture;
        double[]? Features(string p, DateOnly d, int age)
        {
            var days = daily[p];
            if (!days.TryGetValue(d, out var t) || t.Hr == null || t.Sbp == null || t.Spo2 == null) return null;
            var prev = Enumerable.Range(1, 7).Select(k => days.GetValueOrDefault(d.AddDays(-k))).Where(a => a != null).ToList();
            var h = prev.Where(a => a!.Hr != null).Select(a => a!.Hr!.Value).ToList();
            var s = prev.Where(a => a!.Sbp != null).Select(a => a!.Sbp!.Value).ToList();
            var o = prev.Where(a => a!.Spo2 != null).Select(a => a!.Spo2!.Value).ToList();
            if (h.Count < 3 || s.Count < 3 || o.Count < 3) { shortHist++; return null; }
            double ah = h.Average(), asb = s.Average(), ao = o.Average();
            return new[] { t.Hr.Value, t.Sbp.Value, t.Spo2.Value, ah, asb, ao, t.Hr.Value - ah, t.Sbp.Value - asb, t.Spo2.Value - ao,
                           t.MinSpo2 ?? t.Spo2.Value, t.MaxSbp ?? t.Sbp.Value, t.Risk ? 1 : 0, age };
        }

        var ages = clean.GroupBy(r => r.PatientId).ToDictionary(g => g.Key, g => g.First().Age);
        foreach (var p in patients)
            foreach (var (d, today) in daily[p])
            {
                if (!daily[p].TryGetValue(d.AddDays(1), out var next)) { noNext++; continue; }   // tomorrow unknown -> no target
                var x = Features(p, d, ages[p]);
                if (x == null) continue;
                samples.Add(new Sample(p, d, x, next.Risk ? 1 : 0, today.Risk ? 1 : 0));
            }
        gaps.Add(new("Days dropped from modelling: tomorrow has no reading (target unknown) or fewer than 3 days of history", noNext + shortHist, "Not filled with guesses - simply not used"));

        // ---------------------------------------------------------------- 4. split by DATE (never random)
        var train = samples.Where(s => s.Date <= TrainTo).ToList();
        var test = samples.Where(s => s.Date >= TestFrom).ToList();
        var xtr = train.Select(s => s.X).ToArray(); var ytr = train.Select(s => s.Y).ToArray(); var xte = test.Select(s => s.X).ToArray();

        // ---------------------------------------------------------------- 5/6. baseline + models
        var lr = LogisticModel.Fit(xtr, ytr, balanced: true);
        var pLr = xte.Select(lr.Proba).ToArray();
        var pRf = TreeModels.ForestProba(xtr, ytr, xte);
        var pGb = TreeModels.BoostProba(xtr, ytr, xte);

        var testRows = test.Select((s, i) => new HssTestRow(s.Patient, s.Date.ToString("yyyy-MM-dd"), s.Y, s.Baseline,
            new[] { Math.Round(pLr[i], 3), Math.Round(pRf[i], 3), Math.Round(pGb[i], 3) })).ToList();

        // ---------------------------------------------------------------- worked example: P003 on 10 October
        var ex = test.Concat(train).FirstOrDefault(s => s.Patient == "P003" && s.Date == new DateOnly(2026, 10, 10));
        HssExample example;
        if (ex != null)
        {
            var rows = new List<FeatureRow>
            {
                new("Heart rate (bpm)", Math.Round(ex.X[0], 1), Math.Round(ex.X[3], 1), Math.Round(ex.X[6], 1)),
                new("Systolic BP (mmHg)", Math.Round(ex.X[1], 1), Math.Round(ex.X[4], 1), Math.Round(ex.X[7], 1)),
                new("SpO2 (%)", Math.Round(ex.X[2], 1), Math.Round(ex.X[5], 1), Math.Round(ex.X[8], 1)),
            };
            example = new HssExample("P003", "2026-10-10", rows, (int)ex.X[11], ex.Baseline, ex.Y, Math.Round(lr.Proba(ex.X), 3),
                ex.Baseline == 0 && ex.Y == 1
                    ? "The baseline predicts no risk because no limit was crossed that day. The limit was crossed the next day, so the baseline missed it - it can never warn about the first risk day."
                    : "See the chart for the days around this evening.");
        }
        else example = new HssExample("P003", "2026-10-10", new(), 0, 0, 0, 0, "Not available");

        // ---------------------------------------------------------------- tonight's review list (last evening in the data)
        var last = to;
        var review = new List<ReviewRow>();
        foreach (var p in patients)
        {
            var x = Features(p, last, ages[p]);
            if (x == null) continue;
            var prob = lr.Proba(x);
            var contrib = lr.Contributions(x);
            var reasons = contrib.Select((c, j) => (c, j)).Where(v => v.c > 0.15 && !FeatureNames[v.j].StartsWith("age")).OrderByDescending(v => v.c).Take(2)
                .Select(v => Reason(FeatureNames[v.j], x[v.j])).ToArray();
            review.Add(new ReviewRow(p, last.ToString("yyyy-MM-dd"), Math.Round(prob, 3), reasons, Math.Round(x[0], 1), Math.Round(x[1], 1), Math.Round(x[2], 1)));
        }
        review = review.OrderByDescending(r => r.Probability).Take(15).ToList();

        var testRisk = test.Count(s => s.Y == 1);
        var weights = FeatureNames.Select((n, j) => new WeightRow(n, Math.Round(lr.Weights[j], 3))).OrderByDescending(w => Math.Abs(w.Weight)).ToList();
        var allDays = daily.Values.SelectMany(d => d.Values).ToList();

        var result = new HssResult
        {
            Spo2Limit = spo2Limit, SbpLimit = sbpLimit,
            Overview = new HssOverview(patients.Count, raw.Count, clean.Count(r => r.HeartRate != null || r.SystolicBp != null || r.Spo2 != null), haveDays,
                from.ToString("yyyy-MM-dd"), to.ToString("yyyy-MM-dd"), Math.Round(100.0 * allDays.Count(a => a.Risk) / allDays.Count, 1)),
            Gaps = gaps,
            Split = new SplitInfo("2026-09-01", TrainTo.ToString("yyyy-MM-dd"), TestFrom.ToString("yyyy-MM-dd"), to.AddDays(-1).ToString("yyyy-MM-dd"), train.Count, test.Count,
                "30 Oct is skipped: its target day (31 Oct) belongs to the test period. Training and test never share a day."),
            TestRiskDays = testRisk,
            AlwaysNoRiskAccuracy = Math.Round(100.0 * (test.Count - testRisk) / Math.Max(1, test.Count), 1),
            Features = FeatureNames.ToList(),
            Example = example,
            Models = new()
            {
                new("baseline", "Baseline: same status as today", "If the patient crossed the limit today, predict they will tomorrow. No machine learning.", 0.5),
                new("lr", "Logistic regression", "Gives each feature a weight, adds them up and turns the total into a probability. Easy to explain.", 0.5),
                new("rf", "Random forest", "Combines many small decision trees; can find more complex patterns but is harder to explain.", 0.2),
                new("gb", "Gradient boosting", "Trees built one after another, each fixing the mistakes of the previous ones.", 0.25),
            },
            Test = testRows, Weights = weights, Review = review, ReviewDate = last.ToString("yyyy-MM-dd"),
        };
        return new HssContext { Result = result, Daily = daily };
    }

    static string Reason(string feature, double v) => feature switch
    {
        "spo2_change" => $"SpO2 {v:+0.0;-0.0} vs own 7-day normal",
        "sbp_change" => $"Systolic BP {v:+0.0;-0.0} vs own 7-day normal",
        "hr_change" => $"Heart rate {v:+0.0;-0.0} vs own 7-day normal",
        "spo2_today" => $"SpO2 low today ({v:0.0}%)",
        "spo2_min_today" => $"Lowest SpO2 today {v:0.0}%",
        "sbp_today" => $"Systolic BP high today ({v:0})",
        "sbp_max_today" => $"Highest systolic BP today {v:0}",
        "hr_today" => $"Heart rate high today ({v:0})",
        "risk_today" => "A limit was already crossed today",
        _ => feature,
    };

    public static PatientSeries Series(HssContext ctx, string patient)
    {
        var all = ctx.Daily.Keys.OrderBy(k => k).ToList();
        if (!ctx.Daily.TryGetValue(patient, out var days)) { patient = all[0]; days = ctx.Daily[patient]; }
        return new PatientSeries(patient, ctx.Result.Spo2Limit, ctx.Result.SbpLimit,
            days.Select(kv => new DailyPoint(kv.Key.ToString("yyyy-MM-dd"), Round(kv.Value.Hr), Round(kv.Value.Sbp), Round(kv.Value.Spo2), kv.Value.Risk, kv.Value.Device)).ToList(), all);
    }

    static double? Round(double? v) => v is double d ? Math.Round(d, 1) : null;
}
