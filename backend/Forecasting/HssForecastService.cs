namespace Backend.Forecasting;

public record GapRow(string UseCase, string Gap, int Count, string WhyItMatters, string SafeHandling);
public record Confusion(int Tp, int Fp, int Fn, int Tn);
public record ClassMetrics(double Recall, double Precision, double Accuracy);
public record FlagDto(string PatientId, double Probability, double Hr, double Sbp, double Spo2, double DHr, double DSbp, double DSpo2, bool RiskToday, string Reason);
public record WeightDto(string Feature, double Weight);
public record SeriesPoint(string Date, double? Spo2, double? Sbp, double? Hr);
public record FeatureExample(string PatientId, string Date, double[] Today, double[] Avg7, double[] Change, int RiskToday, int RiskTomorrow, bool BaselineHit);

public class HssResult
{
    public object Summary { get; set; } = new();
    public List<GapRow> Gaps { get; set; } = new();
    public double Threshold { get; set; }
    public Confusion Model { get; set; } = new(0, 0, 0, 0);
    public Confusion Baseline { get; set; } = new(0, 0, 0, 0);
    public ClassMetrics ModelMetrics { get; set; } = new(0, 0, 0);
    public ClassMetrics BaselineMetrics { get; set; } = new(0, 0, 0);
    public double AlwaysNoRiskAccuracy { get; set; }
    public string Conclusion { get; set; } = "";
    public List<WeightDto> Weights { get; set; } = new();
    public FeatureExample? Example { get; set; }
    public string FlagDate { get; set; } = "";
    public List<FlagDto> Flagged { get; set; } = new();
    public string PatientId { get; set; } = "";
    public List<string> Patients { get; set; } = new();
    public List<SeriesPoint> Series { get; set; } = new();
    public string Disclaimer { get; set; } = "A flag is a request for clinician review. It is never a diagnosis and must not trigger treatment by itself.";
}

/// <summary>
/// HSS use case: remote patient monitoring. Builds synthetic home-device readings, cleans them, creates features
/// from the past only, splits by date, trains a logistic regression, and compares it with the "same status as today" baseline.
/// </summary>
public class HssForecastService
{
    static readonly string[] FeatureNames = { "Heart rate today", "Systolic BP today", "SpO2 today", "Heart rate change", "Systolic BP change", "SpO2 change", "Risk status today" };
    static readonly DateTime DemoStart = new(2026, 9, 1), DemoEnd = new(2026, 11, 30);

    record Raw(string Patient, DateTime At, string Device, double? Hr, double? Sbp, double? Spo2);
    class Day { public string P = ""; public DateTime D; public double? Hr, Sbp, Spo2; public bool Risk; }
    class Row { public string P = ""; public DateTime D; public double[] X = Array.Empty<double>(); public int? Y; public bool RiskToday; public double[] Today = new double[3], Avg7 = new double[3]; }

    Pipeline? _pipe; readonly object _lock = new();
    Pipeline P { get { lock (_lock) return _pipe ??= Build(Generate(), "Built-in synthetic demo data"); } }
    public string Source { get { lock (_lock) return (_pipe ??= Build(Generate(), "Built-in synthetic demo data")).Source; } }

    /// <summary>Replace the dataset with an uploaded CSV (columns: patient_id, timestamp, heart_rate, systolic_bp, spo2; optional device_id).</summary>
    public void LoadCsv(string text, string name)
    {
        var (h, rows) = CsvUtil.Read(text);
        int cp = CsvUtil.Col(h, "patient_id", "patient", "patientid", "pid"), ct = CsvUtil.Col(h, "timestamp", "reading_time", "datetime", "date_time", "time", "date", "recorded_at");
        int cd = CsvUtil.Col(h, "device_id", "device"), ch = CsvUtil.Col(h, "heart_rate", "hr", "heartrate", "pulse"), cs = CsvUtil.Col(h, "systolic_bp", "sbp", "systolic", "bp_systolic", "bp"), co = CsvUtil.Col(h, "spo2", "oxygen", "spo_2", "o2");
        if (cp < 0 || ct < 0) throw new InvalidDataException("Required columns: patient_id and timestamp (plus heart_rate, systolic_bp, spo2).");
        if (ch < 0 && cs < 0 && co < 0) throw new InvalidDataException("Need at least one of heart_rate, systolic_bp, spo2.");
        var raw = new List<Raw>(); int badRows = 0;
        foreach (var r in rows)
        {
            if (!DateTime.TryParse(CsvUtil.Cell(r, ct), System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var at) || CsvUtil.Cell(r, cp) == "") { badRows++; continue; }
            raw.Add(new Raw(CsvUtil.Cell(r, cp), at, CsvUtil.Cell(r, cd), CsvUtil.Num(CsvUtil.Cell(r, ch)), CsvUtil.Num(CsvUtil.Cell(r, cs)), CsvUtil.Num(CsvUtil.Cell(r, co))));
        }
        if (raw.Count == 0) throw new InvalidDataException("No usable rows: check the timestamp format and patient_id column.");
        var warn = new List<string>(); if (badRows > 0) warn.Add($"{badRows} row(s) skipped: missing patient_id or unreadable timestamp.");
        var built = Build(raw, name, warn);
        lock (_lock) _pipe = built;
    }

    public void Reset() { lock (_lock) _pipe = null; }

    public string SampleCsv()
    {
        var sb = new System.Text.StringBuilder("patient_id,timestamp,device_id,heart_rate,systolic_bp,spo2\n");
        foreach (var r in Generate()) sb.Append($"{r.Patient},{r.At:yyyy-MM-dd HH:mm:ss},{r.Device},{r.Hr?.ToString(System.Globalization.CultureInfo.InvariantCulture)},{r.Sbp?.ToString(System.Globalization.CultureInfo.InvariantCulture)},{r.Spo2?.ToString(System.Globalization.CultureInfo.InvariantCulture)}\n");
        return sb.ToString();
    }

    class Pipeline
    {
        public List<GapRow> Gaps = new();
        public List<Day> Days = new();
        public List<Row> Train = new(), Test = new(), Latest = new();
        public double[] W = Array.Empty<double>(); public double[] Mean = Array.Empty<double>(), Std = Array.Empty<double>();
        public double[] TestProb = Array.Empty<double>();
        public int RawRows, Cleaned, Patients;
        public FeatureExample? Example;
        public DateTime Start, End, TrainLast, TestFirst;
        public string Source = ""; public List<string> Warnings = new();
    }

    public HssResult Run(double threshold, string? patientId)
    {
        var p = P;
        threshold = Math.Clamp(threshold, 0.05, 0.95);
        var res = new HssResult { Threshold = threshold, Gaps = p.Gaps, Weights = p.W.Take(FeatureNames.Length).Select((w, i) => new WeightDto(FeatureNames[i], Num.Round(w, 2))).ToList(), Example = p.Example };

        int tp = 0, fp = 0, fn = 0, tn = 0, btp = 0, bfp = 0, bfn = 0, btn = 0;
        for (int i = 0; i < p.Test.Count; i++)
        {
            bool actual = p.Test[i].Y == 1, pred = p.TestProb[i] >= threshold, bpred = p.Test[i].RiskToday;
            if (pred) { if (actual) tp++; else fp++; } else { if (actual) fn++; else tn++; }
            if (bpred) { if (actual) btp++; else bfp++; } else { if (actual) bfn++; else btn++; }
        }
        res.Model = new(tp, fp, fn, tn); res.Baseline = new(btp, bfp, bfn, btn);
        res.ModelMetrics = Metrics(tp, fp, fn, tn); res.BaselineMetrics = Metrics(btp, bfp, bfn, btn);
        int total = p.Test.Count, risk = tp + fn;
        res.AlwaysNoRiskAccuracy = Num.Round(100.0 * (total - risk) / Math.Max(1, total), 1);
        res.Conclusion = $"The model caught {res.ModelMetrics.Recall:0}% of risk days (baseline {res.BaselineMetrics.Recall:0}%) but raised {fp} false alarms (baseline {bfp}). " +
            $"It missed {fn} risk days instead of {bfn}. More flags help recall and hurt precision, so clinicians should decide which balance is safe " +
            $"(move the threshold to see the trade-off). Accuracy alone misleads: a system that always says no risk would score {res.AlwaysNoRiskAccuracy:0.#}% and catch nobody.";

        // flags for tomorrow, from the last day of data
        res.FlagDate = p.End.ToString("yyyy-MM-dd");
        res.Flagged = p.Latest.Select(r => (r, prob: Num.PredictLogistic(p.W, Num.Scale(r.X, p.Mean, p.Std))))
            .Where(t => t.prob >= threshold).OrderByDescending(t => t.prob).Take(15)
            .Select(t => new FlagDto(t.r.P, Num.Round(t.prob, 2), Num.Round(t.r.Today[0], 1), Num.Round(t.r.Today[1], 1), Num.Round(t.r.Today[2], 1),
                Num.Round(t.r.X[3], 1), Num.Round(t.r.X[4], 1), Num.Round(t.r.X[5], 1), t.r.RiskToday, Reason(t.r))).ToList();

        res.Patients = p.Days.Select(d => d.P).Distinct().OrderBy(x => x).ToList();
        res.PatientId = patientId != null && res.Patients.Contains(patientId) ? patientId : "P003";
        res.Series = p.Days.Where(d => d.P == res.PatientId).OrderBy(d => d.D)
            .Select(d => new SeriesPoint(d.D.ToString("yyyy-MM-dd"), d.Spo2 is { } s ? Num.Round(s, 1) : null, d.Sbp is { } b ? Num.Round(b, 1) : null, d.Hr is { } h ? Num.Round(h, 1) : null)).ToList();

        res.Summary = new
        {
            patients = p.Patients, rawRows = p.RawRows, cleanedRows = p.Cleaned,
            trainRows = p.Train.Count, testRows = p.Test.Count, trainRisk = p.Train.Count(r => r.Y == 1), testRisk = risk,
            train = $"{p.Start:d MMM yyyy} to {p.TrainLast.AddDays(1):d MMM yyyy}", test = $"{p.TestFirst:d MMM yyyy} to {p.End:d MMM yyyy}", source = p.Source, warnings = p.Warnings,
            target = "risk_next_day = 1 if any reading tomorrow has SpO2 below 92, or systolic BP of 160 or more"
        };
        return res;
    }

    static FeatureExample MakeExample(Row row) => new(row.P, row.D.ToString("yyyy-MM-dd"), row.Today.Select(v => Num.Round(v, 1)).ToArray(), row.Avg7.Select(v => Num.Round(v, 1)).ToArray(),
        new[] { Num.Round(row.X[3], 1), Num.Round(row.X[4], 1), Num.Round(row.X[5], 1) }, row.RiskToday ? 1 : 0, row.Y ?? 0, row.RiskToday);

    static ClassMetrics Metrics(int tp, int fp, int fn, int tn) => new(
        Num.Round(100.0 * tp / Math.Max(1, tp + fn), 0), Num.Round(100.0 * tp / Math.Max(1, tp + fp), 0), Num.Round(100.0 * (tp + tn) / Math.Max(1, tp + fp + fn + tn), 0));

    static string Reason(Row r)
    {
        var parts = new List<string>();
        if (r.RiskToday) parts.Add("limit already crossed today");
        if (r.X[5] <= -1) parts.Add($"SpO2 {r.Today[2]:0.0} ({r.X[5]:0.0} vs own 7-day average)");
        if (r.X[4] >= 8) parts.Add($"systolic BP {r.Today[1]:0} (+{r.X[4]:0} vs own 7-day average)");
        if (r.X[3] >= 6) parts.Add($"heart rate up {r.X[3]:0}");
        return parts.Count == 0 ? "overall pattern scores high" : string.Join("; ", parts);
    }

    // ---------------------------------------------------------------- data generation and pipeline
    static double Gauss(Random r) => Math.Sqrt(-2 * Math.Log(1 - r.NextDouble())) * Math.Cos(2 * Math.PI * r.NextDouble());

    static List<Raw> Generate()
    {
        var rnd = new Random(1516);
        var raw = new List<Raw>();
        int patients = 40;
        int expected = 0;
        for (int i = 1; i <= patients; i++)
        {
            string pid = $"P{i:000}";
            double bHr = 62 + rnd.Next(0, 23), bSbp = 112 + rnd.Next(0, 29), bSpo2 = 95.0 + rnd.NextDouble() * 2.2;
            // episodes: slow drifts that end past the risk limit
            var eps = new List<(DateTime start, int len, int kind)>();
            if (pid == "P003") { bSpo2 = 96.0; eps.Add((new DateTime(2026, 10, 2), 10, 0)); }
            else if (rnd.NextDouble() < 0.45)
            {
                int n = rnd.Next(1, 4);
                for (int e = 0; e < n; e++) eps.Add((DemoStart.AddDays(rnd.Next(5, 80)), rnd.Next(7, 11), rnd.Next(0, 3)));
            }
            string device = $"D{i:000}-1"; DateTime? swap = i % 7 == 0 ? new DateTime(2026, 10, rnd.Next(5, 25)) : null;
            for (var d = DemoStart; d <= DemoEnd; d = d.AddDays(1))
            {
                double dSpo2 = 0, dSbp = 0, dHr = 0;
                foreach (var (s, len, kind) in eps)
                {
                    int t = (int)(d - s).TotalDays;
                    if (t < 0 || t > len + 1) continue;
                    double f = t > len ? 0.4 : (double)t / len;
                    if (kind == 0 || kind == 2) dSpo2 -= (bSpo2 - 90.6) * f * (kind == 2 ? 0.8 : 1);
                    if (kind == 1 || kind == 2) dSbp += (166 - bSbp) * f * (kind == 2 ? 0.85 : 1);
                    dHr += 11 * f;
                }
                for (int slot = 0; slot < 3; slot++)
                {
                    expected++;
                    if (rnd.NextDouble() < 0.035) continue; // missed reading
                    var at = d.AddHours(8 + slot * 6).AddMinutes(rnd.Next(0, 30));
                    string dev = swap is { } sw && d >= sw ? $"D{i:000}-2" : device;
                    double spo2 = Math.Min(100, bSpo2 + dSpo2 + Gauss(rnd) * 0.7);
                    double sbp = bSbp + dSbp + Gauss(rnd) * 5 + (swap is { } s2 && d >= s2 ? 7 : 0);
                    double hr = bHr + dHr + slot * 2 + Gauss(rnd) * 3;
                    double? vS = Math.Round(spo2, 1), vB = Math.Round(sbp, 0), vH = Math.Round(hr, 0);
                    double q = rnd.NextDouble();
                    if (q < 0.004) vS = 0; else if (q < 0.007) vH = 300; else if (q < 0.009) vB = 0;
                    var r = new Raw(pid, at, dev, vH, vB, vS);
                    raw.Add(r);
                    if (rnd.NextDouble() < 0.01) raw.Add(r); // duplicate row
                }
            }
        }

        return raw;
    }

    static Pipeline Build(List<Raw> raw, string source, List<string>? warnings = null)
    {
        int patients = raw.Select(r => r.Patient).Distinct().Count();
        var start = raw.Min(r => r.At).Date; var end = raw.Max(r => r.At).Date;
        int span = (int)(end - start).TotalDays + 1;
        if (span < 14) throw new InvalidDataException("Need at least 14 days of readings to split into training and test dates.");
        int expected = patients * span * 3;
        int testDays = Math.Max(3, Math.Min(30, span / 3));
        var testFirst = end.AddDays(-testDays);
        var pipe = new Pipeline { RawRows = raw.Count, Patients = patients, Start = start, End = end, TestFirst = testFirst, TrainLast = testFirst.AddDays(-2), Source = source, Warnings = warnings ?? new() };
        // ---- clean
        var distinct = raw.GroupBy(r => (r.Patient, r.At)).Select(g => g.First()).ToList();
        int dupes = raw.Count - distinct.Count;
        int impossible = 0;
        var clean = new List<Raw>();
        foreach (var r in distinct)
        {
            double? hr = r.Hr, sbp = r.Sbp, spo = r.Spo2;
            if (hr is < 30 or > 220) { hr = null; impossible++; }
            if (sbp is < 60 or > 250) { sbp = null; impossible++; }
            if (spo is < 70 or > 100) { spo = null; impossible++; }
            clean.Add(r with { Hr = hr, Sbp = sbp, Spo2 = spo });
        }
        pipe.Cleaned = clean.Count;
        int missed = expected - distinct.Count;
        int replaced = distinct.GroupBy(r => r.Patient).Count(g => g.Select(x => x.Device).Distinct().Count() > 1);
        pipe.Gaps = new()
        {
            new("Both", "Duplicate rows", dupes, "The same record is counted twice", "Removed the extra copy"),
            new("HSS", "Missed readings", missed, "Silence does not mean the patient is well", "Left blank and counted; never assumed normal"),
            new("HSS", "Impossible values", impossible, "They distort averages", "Treated as missing"),
            new("HSS", "Device replaced", replaced, "A jump may come from the device, not the patient", "Noted the patients; device ID is kept for before/after comparison")
        };

        // ---- daily aggregation (a day with no reading simply has no row)
        foreach (var g in clean.GroupBy(r => (r.Patient, Day: r.At.Date)))
        {
            var rows = g.ToList();
            double? Avg(Func<Raw, double?> f) { var v = rows.Select(f).Where(x => x.HasValue).Select(x => x!.Value).ToList(); return v.Count == 0 ? null : v.Average(); }
            pipe.Days.Add(new Day
            {
                P = g.Key.Patient, D = g.Key.Day, Hr = Avg(r => r.Hr), Sbp = Avg(r => r.Sbp), Spo2 = Avg(r => r.Spo2),
                Risk = rows.Any(r => r.Spo2 is < 92 || r.Sbp is >= 160)
            });
        }

        // ---- features from the past only, target from tomorrow
        foreach (var g in pipe.Days.GroupBy(d => d.P))
        {
            var byDate = g.ToDictionary(d => d.D);
            foreach (var d in g.OrderBy(x => x.D))
            {
                var prev = Enumerable.Range(1, 7).Select(k => byDate.GetValueOrDefault(d.D.AddDays(-k))).Where(x => x != null).Select(x => x!).ToList();
                if (prev.Count < 3) continue;
                double Pa(Func<Day, double?> f, double fallback) { var v = prev.Select(f).Where(x => x.HasValue).Select(x => x!.Value).ToList(); return v.Count == 0 ? fallback : v.Average(); }
                double a1 = Pa(x => x.Hr, 70), a2 = Pa(x => x.Sbp, 125), a3 = Pa(x => x.Spo2, 96);
                double t1 = d.Hr ?? a1, t2 = d.Sbp ?? a2, t3 = d.Spo2 ?? a3;
                var row = new Row
                {
                    P = d.P, D = d.D, RiskToday = d.Risk, Today = new[] { t1, t2, t3 }, Avg7 = new[] { a1, a2, a3 },
                    X = new[] { t1, t2, t3, t1 - a1, t2 - a2, t3 - a3, d.Risk ? 1.0 : 0.0 },
                    Y = byDate.TryGetValue(d.D.AddDays(1), out var tm) ? (tm.Risk ? 1 : 0) : null
                };
                if (d.D == pipe.End) pipe.Latest.Add(row);
                else if (row.Y.HasValue && d.D <= pipe.TrainLast) pipe.Train.Add(row);
                else if (row.Y.HasValue && d.D >= pipe.TestFirst) pipe.Test.Add(row);
                if (pipe.Example == null && d.P == "P003" && d.D == new DateTime(2026, 10, 10)) pipe.Example = MakeExample(row);
            }
        }

        if (pipe.Example == null)
        {
            // uploaded data: show the first day the baseline would miss (risk tomorrow, none today)
            var ex = pipe.Train.Concat(pipe.Test).OrderBy(r => r.D).FirstOrDefault(r => r.Y == 1 && !r.RiskToday);
            if (ex != null) pipe.Example = MakeExample(ex);
        }
        if (pipe.Train.Count < 30 || pipe.Test.Count < 5)
            throw new InvalidDataException($"Not enough patient-days after cleaning (train {pipe.Train.Count}, test {pipe.Test.Count}). Each patient needs several consecutive days of readings.");
        if (pipe.Train.All(r => r.Y == 0) || pipe.Train.All(r => r.Y == 1))
            throw new InvalidDataException("The training period has no risk days (or only risk days), so a model cannot learn the pattern.");
        // ---- train logistic regression on the training dates only
        var xs = pipe.Train.Select(r => r.X).ToArray();
        (pipe.Mean, pipe.Std) = Num.Fit(xs);
        var scaled = xs.Select(r => Num.Scale(r, pipe.Mean, pipe.Std)).ToArray();
        pipe.W = Num.TrainLogistic(scaled, pipe.Train.Select(r => r.Y ?? 0).ToArray(), posWeight: 8);
        pipe.TestProb = pipe.Test.Select(r => Num.PredictLogistic(pipe.W, Num.Scale(r.X, pipe.Mean, pipe.Std))).ToArray();
        return pipe;
    }
}
