using System.Collections.Concurrent;
using System.Globalization;
using AgenticForecast.Api.Configuration;
using AgenticForecast.Api.Domain.Common;
using Microsoft.Extensions.Options;

namespace AgenticForecast.Api.Domain.Hss;

public sealed record HssReading(string PatientId, DateTime Time, string DeviceId, double? HeartRate, double? Systolic, double? SpO2);

public sealed record HssDay(string PatientId, DateOnly Date, string DeviceId, int Readings,
    double? HeartRate, double? Systolic, double? SpO2, double? MinSpO2, double? MaxSystolic, int RiskToday);

/// <summary>One patient on one evening: today's values, their own 7-day normal, and the change.</summary>
public sealed record HssFeatureRow(string PatientId, DateOnly Date,
    double HeartRate, double Systolic, double SpO2,
    double HeartRatePrev7, double SystolicPrev7, double SpO2Prev7,
    double MinSpO2, double MaxSystolic, int RiskToday, int? RiskNextDay)
{
    public double HeartRateChange => HeartRate - HeartRatePrev7;
    public double SystolicChange => Systolic - SystolicPrev7;
    public double SpO2Change => SpO2 - SpO2Prev7;

    public static readonly string[] FeatureNames =
    [
        "heart_rate_today", "systolic_today", "spo2_today",
        "heart_rate_change", "systolic_change", "spo2_change",
        "min_spo2_today", "max_systolic_today", "risk_today"
    ];

    public double[] ToVector() =>
    [
        HeartRate, Systolic, SpO2,
        HeartRateChange, SystolicChange, SpO2Change,
        MinSpO2, MaxSystolic, RiskToday
    ];
}

/// <summary>
/// HSS use case: every evening, predict which patients may cross a risk threshold tomorrow,
/// so a clinician can review them first. A flag is a request for review, never a diagnosis.
/// </summary>
public sealed class HssService
{
    private const double FlagThreshold = 0.5;
    private readonly DataOptions _opt;
    private readonly Lazy<Loaded> _data;
    private readonly ConcurrentDictionary<DateOnly, LogisticRegression> _flagModels = new();

    public HssService(IOptions<DataOptions> options, IWebHostEnvironment env)
    {
        _opt = options.Value;
        var path = Path.IsPathRooted(_opt.HssReadingsPath) ? _opt.HssReadingsPath : Path.Combine(env.ContentRootPath, _opt.HssReadingsPath);
        _data = new Lazy<Loaded>(() => Load(path), LazyThreadSafetyMode.ExecutionAndPublication);
    }

    public IReadOnlyList<string> PatientIds => _data.Value.Days.Select(d => d.PatientId).Distinct().OrderBy(x => x).ToList();

    // ---------------------------------------------------------------- data quality

    public object DataQualityReport()
    {
        var d = _data.Value;
        return new
        {
            file = "hss_patient_readings.csv (synthetic)",
            raw_rows = d.RawRows,
            patients = d.Days.Select(x => x.PatientId).Distinct().Count(),
            date_range = new { from = d.FirstDate.ToString("yyyy-MM-dd"), to = d.LastDate.ToString("yyyy-MM-dd") },
            gaps = new object[]
            {
                new { gap = "Duplicate rows", count = d.Duplicates, handling = "Removed the extra copy" },
                new { gap = "Impossible heart rate (<25 or >250 bpm)", count = d.BadHeartRate, handling = "Treated as missing" },
                new { gap = "Impossible systolic BP (<60 or >260 mmHg)", count = d.BadSystolic, handling = "Treated as missing" },
                new { gap = "Impossible SpO2 (<50 or >100 %)", count = d.BadSpO2, handling = "Treated as missing" },
                new { gap = "Missed readings (expected 3 per patient per day)", count = d.MissedReadings, handling = "Left blank and counted; never assumed normal" },
                new { gap = "Patient-days with no readings at all", count = d.EmptyPatientDays, handling = "No features for that day; not assumed normal" },
                new { gap = "Device replaced", count = d.DeviceChanges.Count, handling = "Date noted; compare readings before and after" }
            },
            device_changes = d.DeviceChanges,
            risk_rule = $"Training rule only: risk if any reading has SpO2 < {_opt.SpO2RiskBelow} or systolic >= {_opt.SystolicRiskAtOrAbove}. Clinicians set real limits.",
            risk_days = d.Days.Count(x => x.RiskToday == 1),
            patient_days = d.Days.Count
        };
    }

    // ---------------------------------------------------------------- features for one patient

    public object PatientFeatures(string patientId, DateOnly? date)
    {
        var d = _data.Value;
        var pid = patientId.Trim().ToUpperInvariant();
        var day = date ?? d.LastDate;
        var row = d.Features.FirstOrDefault(f => f.PatientId == pid && f.Date == day);
        var history = d.Days.Where(x => x.PatientId == pid && x.Date <= day && x.Date > day.AddDays(-14))
            .OrderBy(x => x.Date)
            .Select(x => new
            {
                date = x.Date.ToString("yyyy-MM-dd"), readings = x.Readings,
                heart_rate = R(x.HeartRate), systolic = R(x.Systolic), spo2 = R(x.SpO2),
                min_spo2 = R(x.MinSpO2), max_systolic = R(x.MaxSystolic), risk_today = x.RiskToday
            });

        if (row is null)
            return new
            {
                patient_id = pid, date = day.ToString("yyyy-MM-dd"),
                error = "No usable features for this patient on this date (missing readings or under 3 earlier days). Missing data is not a sign the patient is well.",
                last_14_days = history
            };

        return new
        {
            patient_id = pid,
            date = day.ToString("yyyy-MM-dd"),
            features = new object[]
            {
                new { feature = "Heart rate (bpm)", today = R(row.HeartRate), avg_previous_7_days = R(row.HeartRatePrev7), change = R(row.HeartRateChange) },
                new { feature = "Systolic BP (mmHg)", today = R(row.Systolic), avg_previous_7_days = R(row.SystolicPrev7), change = R(row.SystolicChange) },
                new { feature = "SpO2 (%)", today = R(row.SpO2), avg_previous_7_days = R(row.SpO2Prev7), change = R(row.SpO2Change) }
            },
            risk_today = row.RiskToday,
            risk_next_day_actual = row.RiskNextDay,
            last_14_days = history
        };
    }

    // ---------------------------------------------------------------- evaluation

    public object Evaluate()
    {
        var d = _data.Value;
        var train = d.Features.Where(f => f.Date < _opt.HssTestStart && f.RiskNextDay.HasValue).ToList();
        var test = d.Features.Where(f => f.Date >= _opt.HssTestStart && f.RiskNextDay.HasValue).ToList();
        if (train.Count == 0 || test.Count == 0)
            return new { error = "Not enough rows on one side of the time split." };

        var model = LogisticRegression.Train(train.Select(f => f.ToVector()).ToList(), train.Select(f => f.RiskNextDay!.Value).ToList());

        var baseline = ClassificationMetrics.From(test.Select(f => (f.RiskNextDay!.Value, f.RiskToday)));
        var logistic = ClassificationMetrics.From(test.Select(f =>
            (f.RiskNextDay!.Value, model.PredictProbability(f.ToVector()) >= FlagThreshold ? 1 : 0)));

        return new
        {
            split = new
            {
                train = $"{train.Min(f => f.Date):yyyy-MM-dd} to {train.Max(f => f.Date):yyyy-MM-dd} ({train.Count} patient-days)",
                test = $"{test.Min(f => f.Date):yyyy-MM-dd} to {test.Max(f => f.Date):yyyy-MM-dd} ({test.Count} patient-days)",
                rule = "Split by date, never shuffled. Scaling learned from training rows only."
            },
            risk_days_in_test = test.Count(f => f.RiskNextDay == 1),
            baseline = new { method = "Same status as today", metrics = Describe(baseline) },
            model = new { method = "Logistic regression (class-weighted), threshold 0.5", metrics = Describe(logistic) },
            always_no_risk_accuracy = baseline.AlwaysNoRiskAccuracy,
            weights = HssFeatureRow.FeatureNames.Zip(model.Weights, (n, w) => new { feature = n, weight = Math.Round(w, 3) })
                .OrderByDescending(x => Math.Abs(x.weight)),
            reading_guide = "Recall = risk days caught. Precision = flags that were right. Accuracy misleads because risk days are rare. Clinicians decide the safe balance between missed risk days and false alarms."
        };
    }

    // ---------------------------------------------------------------- tonight's flags

    public object FlagPatients(DateOnly? evening)
    {
        var d = _data.Value;
        var day = evening ?? d.LastDate;

        // Train only on rows whose outcome was already known by this evening (no leakage).
        var model = _flagModels.GetOrAdd(day, key =>
        {
            var train = d.Features.Where(f => f.RiskNextDay.HasValue && f.Date < key).ToList();
            if (train.Count < 50) throw new InvalidOperationException($"Too little history before {key:yyyy-MM-dd} to train.");
            return LogisticRegression.Train(train.Select(f => f.ToVector()).ToList(), train.Select(f => f.RiskNextDay!.Value).ToList());
        });

        var tonight = d.Features.Where(f => f.Date == day).ToList();
        var scored = tonight
            .Select(f => new { row = f, p = model.PredictProbability(f.ToVector()) })
            .OrderByDescending(x => x.p)
            .ToList();

        var patientsAll = d.Days.Select(x => x.PatientId).Distinct().ToHashSet();
        var noData = patientsAll.Except(tonight.Select(t => t.PatientId)).OrderBy(x => x).ToList();

        return new
        {
            evening = day.ToString("yyyy-MM-dd"),
            predicting_for = day.AddDays(1).ToString("yyyy-MM-dd"),
            patients_scored = scored.Count,
            flagged_count = scored.Count(x => x.p >= FlagThreshold),
            flagged = scored.Where(x => x.p >= FlagThreshold).Select(x => new
            {
                patient_id = x.row.PatientId,
                probability = Math.Round(x.p, 3),
                risk_today = x.row.RiskToday,
                spo2 = new { today = R(x.row.SpO2), normal = R(x.row.SpO2Prev7), change = R(x.row.SpO2Change) },
                systolic = new { today = R(x.row.Systolic), normal = R(x.row.SystolicPrev7), change = R(x.row.SystolicChange) },
                heart_rate = new { today = R(x.row.HeartRate), normal = R(x.row.HeartRatePrev7), change = R(x.row.HeartRateChange) },
                reason = Reason(x.row)
            }),
            watch_list = scored.Where(x => x.p is >= 0.3 and < FlagThreshold)
                .Select(x => new { patient_id = x.row.PatientId, probability = Math.Round(x.p, 3) }),
            no_usable_data = noData,
            no_usable_data_note = "These patients had no usable readings or too little history tonight. Silence does not mean the patient is well.",
            safety = "Each flag is a request for clinician review. It is not a diagnosis and must not trigger treatment by itself."
        };
    }

    private static string Reason(HssFeatureRow r)
    {
        var parts = new List<string>();
        if (r.RiskToday == 1) parts.Add("crossed the training limit today");
        if (r.SpO2Change <= -1) parts.Add($"SpO2 {Math.Abs(r.SpO2Change):0.0} below own 7-day normal");
        if (r.SystolicChange >= 8) parts.Add($"systolic {r.SystolicChange:0.0} above own normal");
        if (r.HeartRateChange >= 8) parts.Add($"heart rate {r.HeartRateChange:0.0} above own normal");
        return parts.Count == 0 ? "combination of small changes" : string.Join("; ", parts);
    }

    private static object Describe(ClassificationMetrics m) => new
    {
        true_positive = m.TruePositive, false_positive = m.FalsePositive,
        false_negative = m.FalseNegative, true_negative = m.TrueNegative,
        recall = m.Recall, precision = m.Precision, accuracy = m.Accuracy
    };

    private static double? R(double? v) => v.HasValue ? Math.Round(v.Value, 1) : null;

    // ---------------------------------------------------------------- loading + cleaning

    private sealed class Loaded
    {
        public int RawRows, Duplicates, BadHeartRate, BadSystolic, BadSpO2, MissedReadings, EmptyPatientDays;
        public DateOnly FirstDate, LastDate;
        public List<object> DeviceChanges = [];
        public List<HssDay> Days = [];
        public List<HssFeatureRow> Features = [];
    }

    private Loaded Load(string path)
    {
        if (!File.Exists(path)) throw new FileNotFoundException($"HSS file not found: {path}");
        var l = new Loaded();
        var seen = new HashSet<string>();
        var readings = new List<HssReading>();

        foreach (var row in Csv.Read(path))
        {
            l.RawRows++;
            var key = string.Join('|', row.Values);
            if (!seen.Add(key)) { l.Duplicates++; continue; }

            if (!DateTime.TryParse(row.Text("reading_time"), CultureInfo.InvariantCulture, DateTimeStyles.None, out var t)) continue;

            var hr = row.Num("heart_rate");
            var sbp = row.Num("systolic_bp");
            var spo2 = row.Num("spo2");
            if (hr is < 25 or > 250) { l.BadHeartRate++; hr = null; }
            if (sbp is < 60 or > 260) { l.BadSystolic++; sbp = null; }
            if (spo2 is < 50 or > 100) { l.BadSpO2++; spo2 = null; }

            readings.Add(new HssReading(row.Text("patient_id").ToUpperInvariant(), t, row.Text("device_id"), hr, sbp, spo2));
        }

        l.FirstDate = DateOnly.FromDateTime(readings.Min(r => r.Time));
        l.LastDate = DateOnly.FromDateTime(readings.Max(r => r.Time));
        var totalDays = l.LastDate.DayNumber - l.FirstDate.DayNumber + 1;

        foreach (var patient in readings.GroupBy(r => r.PatientId))
        {
            var ordered = patient.OrderBy(r => r.Time).ToList();
            for (var i = 1; i < ordered.Count; i++)
                if (ordered[i].DeviceId != ordered[i - 1].DeviceId)
                    l.DeviceChanges.Add(new { patient_id = patient.Key, date = ordered[i].Time.ToString("yyyy-MM-dd"), from = ordered[i - 1].DeviceId, to = ordered[i].DeviceId });

            var byDay = ordered.GroupBy(r => DateOnly.FromDateTime(r.Time)).ToDictionary(g => g.Key, g => g.ToList());
            l.EmptyPatientDays += totalDays - byDay.Count;
            l.MissedReadings += totalDays * 3 - ordered.Count;

            foreach (var (date, rs) in byDay)
            {
                var risk = rs.Any(r => r.SpO2 < _opt.SpO2RiskBelow || r.Systolic >= _opt.SystolicRiskAtOrAbove) ? 1 : 0;
                l.Days.Add(new HssDay(patient.Key, date, rs[^1].DeviceId, rs.Count,
                    Avg(rs.Select(r => r.HeartRate)), Avg(rs.Select(r => r.Systolic)), Avg(rs.Select(r => r.SpO2)),
                    rs.Select(r => r.SpO2).Where(v => v.HasValue).Min(), rs.Select(r => r.Systolic).Where(v => v.HasValue).Max(),
                    risk));
            }
        }
        l.MissedReadings = Math.Max(0, l.MissedReadings);

        l.Features = BuildFeatures(l.Days);
        return l;
    }

    /// <summary>Features use only today and earlier days. The 7-day average excludes today (shift first, then average).</summary>
    private static List<HssFeatureRow> BuildFeatures(List<HssDay> days)
    {
        var result = new List<HssFeatureRow>();
        foreach (var patient in days.GroupBy(d => d.PatientId))
        {
            var map = patient.ToDictionary(d => d.Date);
            foreach (var today in patient.OrderBy(d => d.Date))
            {
                if (today.HeartRate is null || today.Systolic is null || today.SpO2 is null) continue;

                var prev = Enumerable.Range(1, 7)
                    .Select(k => map.GetValueOrDefault(today.Date.AddDays(-k)))
                    .Where(x => x is not null).Select(x => x!).ToList();
                var hr7 = Avg(prev.Select(p => p.HeartRate));
                var sbp7 = Avg(prev.Select(p => p.Systolic));
                var spo7 = Avg(prev.Select(p => p.SpO2));
                if (prev.Count < 3 || hr7 is null || sbp7 is null || spo7 is null) continue;

                int? next = map.TryGetValue(today.Date.AddDays(1), out var tomorrow) ? tomorrow.RiskToday : null;

                result.Add(new HssFeatureRow(today.PatientId, today.Date,
                    today.HeartRate.Value, today.Systolic.Value, today.SpO2.Value,
                    hr7.Value, sbp7.Value, spo7.Value,
                    today.MinSpO2 ?? today.SpO2.Value, today.MaxSystolic ?? today.Systolic.Value,
                    today.RiskToday, next));
            }
        }
        return result;
    }

    private static double? Avg(IEnumerable<double?> values)
    {
        var v = values.Where(x => x.HasValue).Select(x => x!.Value).ToList();
        return v.Count == 0 ? null : v.Average();
    }
}
