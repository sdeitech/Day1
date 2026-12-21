using System.Collections.Concurrent;
using System.Globalization;
using AgenticForecast.Api.Configuration;
using AgenticForecast.Api.Domain.Common;
using Microsoft.Extensions.Options;

namespace AgenticForecast.Api.Domain.Ess;

public sealed record EssDay(DateOnly Date, string Flower, double UnitsSold, double? OpeningStock, bool Stockout,
    int Promotion, string Event, double? Price, double? UnitsWasted);

/// <summary>What is known on the evening before the target day, for one flower.</summary>
public sealed record EssFeatureRow(string Flower, DateOnly Target,
    double Lag1, double Lag7, double Rolling7, int DayOfWeek, int Event, int Promotion, int StockoutYesterday,
    double? Actual, bool ActualWasStockout)
{
    public static readonly string[] FeatureNames =
        ["sales_1_day_ago", "sales_7_days_ago", "avg_previous_7_days", "mon", "tue", "wed", "thu", "fri", "sat", "event", "promotion", "stockout_yesterday"];

    public double[] ToVector()
    {
        var v = new double[12];
        v[0] = Lag1; v[1] = Lag7; v[2] = Rolling7;
        // Sunday is the reference day; one flag for each other weekday.
        var dow = DayOfWeek; // 0 = Sunday
        if (dow >= 1) v[2 + dow] = 1;
        v[9] = Event; v[10] = Promotion; v[11] = StockoutYesterday;
        return v;
    }
}

/// <summary>
/// ESS use case: every evening, predict how many of each flower will sell tomorrow,
/// so the manager can order the right amount.
/// </summary>
public sealed class EssService
{
    private static readonly Dictionary<string, string> NameFixes = new(StringComparer.OrdinalIgnoreCase)
    {
        ["roses"] = "Rose", ["rose"] = "Rose",
        ["marigolds"] = "Marigold", ["marigold"] = "Marigold",
        ["lilly"] = "Lily", ["lilies"] = "Lily", ["lily"] = "Lily",
        ["tulips"] = "Tulip", ["tulip"] = "Tulip",
        ["orchids"] = "Orchid", ["orchid"] = "Orchid"
    };

    private readonly DataOptions _opt;
    private readonly Lazy<Loaded> _data;
    private readonly ConcurrentDictionary<(string, DateOnly), LinearRegression> _forecastModels = new();

    public EssService(IOptions<DataOptions> options, IWebHostEnvironment env)
    {
        _opt = options.Value;
        var path = Path.IsPathRooted(_opt.EssSalesPath) ? _opt.EssSalesPath : Path.Combine(env.ContentRootPath, _opt.EssSalesPath);
        _data = new Lazy<Loaded>(() => Load(path), LazyThreadSafetyMode.ExecutionAndPublication);
    }

    public IReadOnlyList<string> Flowers => _data.Value.Days.Select(d => d.Flower).Distinct().OrderBy(x => x).ToList();

    /// <summary>Known calendar events. These are known in advance, so using them for the target day is not leakage.</summary>
    public static bool IsEvent(DateOnly d)
    {
        if (d.Month == 2 && d.Day is >= 11 and <= 14) return true;                      // Valentine's
        if (d.Month == 5 && d.Day is 10 or 11) return true;                             // Mother's Day (approx.)
        DateOnly[] diwali = [new(2025, 10, 20), new(2026, 11, 8), new(2027, 10, 29)];
        return diwali.Any(x => x.DayNumber - d.DayNumber is >= 0 and <= 3);           // Diwali and 3 days before
    }

    /// <summary>Recent daily sales for one flower (for charts). Missing days stay missing.</summary>
    public object History(string flower, DateOnly? to, int days)
    {
        var l = _data.Value;
        var name = Normalise(flower);
        if (!l.ByKey.TryGetValue(name, out var map)) return new { flower = name, error = "Unknown flower." };
        var end = to ?? l.LastDate;
        var start = end.AddDays(-Math.Clamp(days, 7, 730) + 1);
        return new
        {
            flower = name,
            from = start.ToString("yyyy-MM-dd"),
            to = end.ToString("yyyy-MM-dd"),
            points = map.Values.Where(d => d.Date >= start && d.Date <= end).OrderBy(d => d.Date).Select(d => new
            {
                date = d.Date.ToString("yyyy-MM-dd"),
                units_sold = d.UnitsSold,
                stockout = d.Stockout,
                is_event = IsEvent(d.Date)
            })
        };
    }

    // ---------------------------------------------------------------- data quality

    public object DataQualityReport()
    {
        var l = _data.Value;
        return new
        {
            file = "ess_flower_sales.csv (synthetic)",
            raw_rows = l.RawRows,
            flowers = Flowers,
            date_range = new { from = l.FirstDate.ToString("yyyy-MM-dd"), to = l.LastDate.ToString("yyyy-MM-dd") },
            gaps = new object[]
            {
                new { gap = "Duplicate rows (same date and flower)", count = l.Duplicates, handling = "Removed the extra copy" },
                new { gap = "Different spellings of one flower", count = l.SpellingFixes, handling = "Standardised the names", variants = l.Variants },
                new { gap = "Dates with no rows at all (shop closed or data lost)", count = l.MissingShopDates.Count, handling = "Not filled with zero; ask the shop", dates = l.MissingShopDates.Select(x => x.ToString("yyyy-MM-dd")) },
                new { gap = "Missing flower-days (single flower absent)", count = l.MissingFlowerDays, handling = "Not filled with zero; rows needing them are skipped" },
                new { gap = "Missing price", count = l.MissingPrice, handling = "Counted; price not used as a feature" },
                new { gap = "Missing units wasted", count = l.MissingWaste, handling = "Counted" },
                new { gap = "Event column blank on a known event day", count = l.MissingEventLabels, handling = "Corrected from the known event calendar" },
                new { gap = "Stockout days", count = l.Days.Count(d => d.Stockout), handling = "Flagged; sales show what was available, not what customers wanted" }
            }
        };
    }

    // ---------------------------------------------------------------- features for one flower/day

    public object FlowerFeatures(string flower, DateOnly target)
    {
        var name = Normalise(flower);
        var row = BuildFeatureRow(_data.Value, name, target);
        if (row is null)
            return new { flower = name, target = target.ToString("yyyy-MM-dd"), error = "Not enough earlier days (needs sales 1 day ago, 7 days ago and at least 4 of the previous 7 days)." };

        return new
        {
            flower = name,
            target = target.ToString("yyyy-MM-dd"),
            target_day = target.DayOfWeek.ToString(),
            features = new
            {
                sales_1_day_ago = row.Lag1,
                sales_7_days_ago = row.Lag7,
                avg_previous_7_days = Math.Round(row.Rolling7, 1),
                is_event = row.Event == 1,
                promotion = row.Promotion == 1,
                stockout_yesterday = row.StockoutYesterday == 1
            },
            baseline_forecast = row.Lag7,
            actual = row.Actual,
            actual_was_stockout = row.ActualWasStockout
        };
    }

    // ---------------------------------------------------------------- evaluation

    public object Evaluate(string? flower)
    {
        var l = _data.Value;
        IReadOnlyList<string> flowers = string.IsNullOrWhiteSpace(flower) ? Flowers : new[] { Normalise(flower!) };
        var perFlower = new List<object>();
        var allBase = new List<(double, double)>();
        var allModel = new List<(double, double)>();

        foreach (var f in flowers)
        {
            var rows = l.Features.Where(r => r.Flower == f && r.Actual.HasValue).ToList();
            var train = rows.Where(r => r.Target < _opt.EssTestStart).ToList();
            var test = rows.Where(r => r.Target >= _opt.EssTestStart && r.Target <= _opt.EssTestEnd).ToList();
            if (train.Count < 30 || test.Count == 0) { perFlower.Add(new { flower = f, error = "Not enough rows." }); continue; }

            var model = LinearRegression.Train(train.Select(r => r.ToVector()).ToList(), train.Select(r => r.Actual!.Value).ToList());

            var basePairs = test.Select(r => (r.Actual!.Value, r.Lag7)).ToList();
            var modelPairs = test.Select(r => (r.Actual!.Value, Math.Max(0, model.Predict(r.ToVector())))).ToList();
            allBase.AddRange(basePairs);
            allModel.AddRange(modelPairs);

            var b = RegressionMetrics.From(basePairs);
            var m = RegressionMetrics.From(modelPairs);
            perFlower.Add(new
            {
                flower = f,
                train_days = train.Count,
                test_days = test.Count,
                stockout_days_in_test = test.Count(r => r.ActualWasStockout),
                baseline = new { method = "Same day last week", mae = b.Mae, wape = b.Wape },
                model = new { method = "Linear (ridge) regression", mae = m.Mae, wape = m.Wape },
                mae_reduction = b.Mae == 0 ? 0 : Math.Round((b.Mae - m.Mae) / b.Mae, 3),
                weights = EssFeatureRow.FeatureNames.Zip(model.Weights, (n, w) => new { feature = n, weight = Math.Round(w, 2) })
                    .OrderByDescending(x => Math.Abs(x.weight)).Take(5)
            });
        }

        var tb = RegressionMetrics.From(allBase);
        var tm = RegressionMetrics.From(allModel);
        return new
        {
            split = new
            {
                train = $"up to {_opt.EssTestStart.AddDays(-1):yyyy-MM-dd}",
                test = $"{_opt.EssTestStart:yyyy-MM-dd} to {_opt.EssTestEnd:yyyy-MM-dd}",
                rule = "Split by date. Features use only earlier days; the 7-day average is shifted by one day before averaging."
            },
            overall = new
            {
                baseline = new { mae = tb.Mae, wape = tb.Wape },
                model = new { mae = tm.Mae, wape = tm.Wape },
                mae_reduction = tb.Mae == 0 ? 0 : Math.Round((tb.Mae - tm.Mae) / tb.Mae, 3)
            },
            per_flower = perFlower,
            reading_guide = "MAE = average units off per day. WAPE = total error as a share of total sales. Report these, not '100% minus WAPE' accuracy. Stockout days understate true demand, so forecasts can run low."
        };
    }

    // ---------------------------------------------------------------- tomorrow's forecast

    public object Forecast(DateOnly? evening, string? flower, bool promotionTomorrow = false)
    {
        var l = _data.Value;
        var day = evening ?? l.LastDate;
        var target = day.AddDays(1);
        IReadOnlyList<string> flowers = string.IsNullOrWhiteSpace(flower) ? Flowers : new[] { Normalise(flower!) };

        var results = new List<object>();
        foreach (var f in flowers)
        {
            var row = BuildFeatureRow(l, f, target, promotionTomorrow ? 1 : null);
            if (row is null) { results.Add(new { flower = f, error = "Missing recent sales; cannot forecast. Not assumed zero." }); continue; }

            var model = _forecastModels.GetOrAdd((f, day), key =>
            {
                var train = l.Features.Where(r => r.Flower == key.Item1 && r.Actual.HasValue && r.Target <= key.Item2).ToList();
                if (train.Count < 30) throw new InvalidOperationException($"Too little history for {key.Item1}.");
                return LinearRegression.Train(train.Select(r => r.ToVector()).ToList(), train.Select(r => r.Actual!.Value).ToList());
            });

            var forecast = Math.Max(0, model.Predict(row.ToVector()));
            var recentStockouts = l.Days.Count(d => d.Flower == f && d.Stockout && d.Date > day.AddDays(-14) && d.Date <= day);
            results.Add(new
            {
                flower = f,
                expected_units = Math.Round(forecast),
                baseline_same_day_last_week = row.Lag7,
                sales_yesterday = row.Lag1,
                event_tomorrow = row.Event == 1,
                stockouts_last_14_days = recentStockouts,
                note = recentStockouts >= 2 ? "Recent stockouts: true demand may be higher than past sales show." : null
            });
        }

        return new
        {
            evening = day.ToString("yyyy-MM-dd"),
            forecast_for = $"{target:yyyy-MM-dd} ({target.DayOfWeek})",
            forecasts = results,
            how_to_use = "Compare each forecast with current stock to decide the order. The manager makes the final call."
        };
    }

    // ---------------------------------------------------------------- internals

    private EssFeatureRow? BuildFeatureRow(Loaded l, string flower, DateOnly target, int? promotionOverride = null)
    {
        if (!l.ByKey.TryGetValue(flower, out var map)) return null;
        if (!map.TryGetValue(target.AddDays(-1), out var lag1) || !map.TryGetValue(target.AddDays(-7), out var lag7)) return null;
        var prev = Enumerable.Range(1, 7).Select(k => map.GetValueOrDefault(target.AddDays(-k))).Where(x => x is not null).ToList();
        if (prev.Count < 4) return null;

        map.TryGetValue(target, out var actual);
        return new EssFeatureRow(flower, target,
            lag1.UnitsSold, lag7.UnitsSold, prev.Average(p => p!.UnitsSold),
            (int)target.DayOfWeek,
            IsEvent(target) ? 1 : 0,
            promotionOverride ?? actual?.Promotion ?? 0,   // promotions are planned ahead, so known the evening before
            lag1.Stockout ? 1 : 0,                         // yesterday's stockout only, never the target day's
            actual?.UnitsSold, actual?.Stockout ?? false);
    }

    private static string Normalise(string raw)
    {
        var t = raw.Trim();
        if (NameFixes.TryGetValue(t, out var fixedName)) return fixedName;
        return t.Length == 0 ? t : char.ToUpperInvariant(t[0]) + t[1..].ToLowerInvariant();
    }

    private sealed class Loaded
    {
        public int RawRows, Duplicates, SpellingFixes, MissingFlowerDays, MissingPrice, MissingWaste, MissingEventLabels;
        public DateOnly FirstDate, LastDate;
        public List<DateOnly> MissingShopDates = [];
        public Dictionary<string, int> Variants = new();
        public List<EssDay> Days = [];
        public Dictionary<string, Dictionary<DateOnly, EssDay>> ByKey = new();
        public List<EssFeatureRow> Features = [];
    }

    private Loaded Load(string path)
    {
        if (!File.Exists(path)) throw new FileNotFoundException($"ESS file not found: {path}");
        var l = new Loaded();
        var seen = new HashSet<(DateOnly, string)>();

        foreach (var row in Csv.Read(path))
        {
            l.RawRows++;
            if (!DateOnly.TryParse(row.Text("date"), CultureInfo.InvariantCulture, out var date)) continue;

            var raw = row.TryGetValue("flower", out var fr) ? fr : "";
            var name = Normalise(raw);
            if (raw != name)
            {
                l.SpellingFixes++;
                var label = $"'{raw}' -> {name}";
                l.Variants[label] = l.Variants.GetValueOrDefault(label) + 1;
            }

            if (!seen.Add((date, name))) { l.Duplicates++; continue; }

            var sold = row.Num("units_sold") ?? 0;
            var stock = row.Num("opening_stock");
            var stockout = row.Num("stockout_flag") == 1 || (stock.HasValue && sold >= stock.Value);
            var ev = row.Text("event");
            var price = row.Num("price");
            var waste = row.Num("units_wasted");
            if (price is null) l.MissingPrice++;
            if (waste is null) l.MissingWaste++;
            if (string.IsNullOrEmpty(ev) && IsEvent(date)) l.MissingEventLabels++;

            l.Days.Add(new EssDay(date, name, sold, stock, stockout, (int)(row.Num("promotion") ?? 0), ev, price, waste));
        }

        l.FirstDate = l.Days.Min(d => d.Date);
        l.LastDate = l.Days.Max(d => d.Date);
        var flowers = l.Days.Select(d => d.Flower).Distinct().ToList();
        var datesWithRows = l.Days.Select(d => d.Date).ToHashSet();

        for (var d = l.FirstDate; d <= l.LastDate; d = d.AddDays(1))
            if (!datesWithRows.Contains(d)) l.MissingShopDates.Add(d);

        foreach (var f in flowers)
        {
            var map = l.Days.Where(d => d.Flower == f).ToDictionary(d => d.Date);
            l.ByKey[f] = map;
            l.MissingFlowerDays += datesWithRows.Count - map.Count;
        }

        foreach (var f in flowers)
            for (var t = l.FirstDate.AddDays(7); t <= l.LastDate; t = t.AddDays(1))
            {
                var row = BuildFeatureRow(l, f, t);
                if (row is not null && row.Actual.HasValue) l.Features.Add(row);
            }

        return l;
    }
}
