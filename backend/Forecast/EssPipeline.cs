using System.Globalization;

namespace Backend.Forecast;

/// <summary>
/// ESS - flower demand forecasting. Every evening: predict units_sold for TOMORROW for each flower so the manager can order.
/// Steps: clean -> features built from earlier days only -> split by date -> baseline (same day last week) -> models -> MAE / WAPE.
/// </summary>
public static class EssPipeline
{
    sealed record CleanRow(DateOnly Date, string Flower, int Sold, int Stockout, bool Promo, string? Event);
    sealed record Sample(string Flower, DateOnly Date, double[] X, double Y, double Baseline, int Stockout);

    static readonly string[] Dow = { "sun", "mon", "tue", "wed", "thu", "fri", "sat" };
    static readonly string[] FlowerNames = SyntheticData.Flowers;

    public static readonly string[] FeatureNames =
        new[] { "sales_1d_ago", "sales_7d_ago", "sales_14d_ago", "avg_last_7d", "avg_last_28d" }
        .Concat(Dow.Select(d => "dow_" + d)).Concat(FlowerNames.Select(f => "flower_" + f.ToLower())).Concat(new[] { "event_planned", "promotion_planned" }).ToArray();

    static readonly DateOnly TrainTo = new(2026, 8, 31), TestFrom = new(2026, 9, 1);

    static string Canonical(string raw)
    {
        var n = new string(raw.Where(char.IsLetter).ToArray()).ToLowerInvariant();
        foreach (var f in FlowerNames) if (n.StartsWith(f.ToLowerInvariant()[..3])) return f;
        return raw.Trim();
    }

    public static EssResult Run(List<EssRaw> raw)
    {
        var gaps = new List<GapRow>();

        // ---------------------------------------------------------------- 1. clean (and write every gap down)
        var renamed = 0;
        var std = raw.Select(r => { var c = Canonical(r.Flower); if (c != r.Flower) renamed++; return r with { Flower = c }; }).ToList();
        gaps.Add(new("Different spellings of one flower (rose, ROSE, Roses, Rosee…)", renamed, "Standardised to one name so a flower is not split into several"));

        var seen = new HashSet<(DateOnly, string)>(); var dedup = new List<EssRaw>();
        foreach (var r in std) if (seen.Add((r.Date, r.Flower))) dedup.Add(r);
        gaps.Add(new("Duplicate rows (same date and flower)", std.Count - dedup.Count, "Removed the extra copy"));

        var minD = dedup.Min(r => r.Date); var maxD = dedup.Max(r => r.Date);
        var present = dedup.Select(r => r.Date).ToHashSet();
        var missingDates = Enumerable.Range(0, maxD.DayNumber - minD.DayNumber + 1).Select(i => minD.AddDays(i)).Where(d => !present.Contains(d)).ToList();
        gaps.Add(new("Missing dates (a closed shop and lost data look the same)", missingDates.Count, "NOT filled with zero - to be confirmed with the shop. Lag features skip these days"));

        gaps.Add(new("Missing price", dedup.Count(r => r.Price == null), "Counted; price is not used as a feature in this version"));
        gaps.Add(new("Missing units_wasted", dedup.Count(r => r.UnitsWasted == null), "Counted; waste is only known after closing, so it is never a feature"));
        gaps.Add(new("Missing opening stock", dedup.Count(r => r.OpeningStock == null), "Counted; the stockout flag recorded by the POS is used instead"));

        var corrected = 0;
        var clean = new List<CleanRow>();
        foreach (var r in dedup)
        {
            var known = SyntheticData.EventOn(r.Date).Name;
            if (r.Event == null && known != null) corrected++;
            clean.Add(new CleanRow(r.Date, r.Flower, r.UnitsSold, r.StockoutFlag, r.Promotion != null, r.Event ?? known));
        }
        gaps.Add(new("Event not recorded on a known event day (Valentine's Day, Diwali, Mother's Day)", corrected, "Corrected from the event calendar - events are planned, so they are known in advance"));

        var stockouts = clean.Count(r => r.Stockout == 1);
        gaps.Add(new("Stockout days (sales show what was available, not what customers wanted)", stockouts, "Flagged and kept; limitation stated - a model trained on them can forecast too low"));

        // ---------------------------------------------------------------- 2. features from EARLIER days only
        var byFlower = clean.GroupBy(r => r.Flower).ToDictionary(g => g.Key, g => g.ToDictionary(r => r.Date));
        int dropped = 0;
        double[]? Build(string f, DateOnly t, bool eventPlanned, bool promoPlanned)
        {
            var d = byFlower[f];
            if (!d.TryGetValue(t.AddDays(-1), out var l1) || !d.TryGetValue(t.AddDays(-7), out var l7) || !d.TryGetValue(t.AddDays(-14), out var l14)) return null;
            var w7 = Enumerable.Range(1, 7).Select(k => d.GetValueOrDefault(t.AddDays(-k))).Where(x => x != null).Select(x => (double)x!.Sold).ToList();
            var w28 = Enumerable.Range(1, 28).Select(k => d.GetValueOrDefault(t.AddDays(-k))).Where(x => x != null).Select(x => (double)x!.Sold).ToList();
            if (w7.Count < 3 || w28.Count < 10) return null;
            var x = new List<double> { l1.Sold, l7.Sold, l14.Sold, w7.Average(), w28.Average() };
            for (var i = 0; i < 7; i++) x.Add((int)t.DayOfWeek == i ? 1 : 0);
            for (var i = 0; i < FlowerNames.Length; i++) x.Add(FlowerNames[i] == f ? 1 : 0);
            x.Add(eventPlanned ? 1 : 0); x.Add(promoPlanned ? 1 : 0);
            return x.ToArray();
        }

        var samples = new List<Sample>();
        foreach (var (f, d) in byFlower)
            foreach (var (t, row) in d.OrderBy(k => k.Key))
            {
                if (t < minD.AddDays(28)) continue;
                var x = Build(f, t, row.Event != null, row.Promo);
                if (x == null) { dropped++; continue; }
                samples.Add(new Sample(f, t, x, row.Sold, x[1], row.Stockout));        // baseline = same day last week
            }
        gaps.Add(new("Days dropped from modelling: a lag (1, 7 or 14 days ago) is missing", dropped, "Not filled; simply not used"));

        // ---------------------------------------------------------------- 3. split by DATE
        var train = samples.Where(s => s.Date <= TrainTo).ToList();
        var test = samples.Where(s => s.Date >= TestFrom).ToList();
        var xtr = train.Select(s => s.X).ToArray(); var ytr = train.Select(s => s.Y).ToArray(); var xte = test.Select(s => s.X).ToArray();

        // ---------------------------------------------------------------- 4/5. baseline + models
        var lin = LinearModel.Fit(xtr, ytr);
        double Clamp(double v) => Math.Max(0, v);
        var pLr = xte.Select(x => Clamp(lin.Predict(x))).ToArray();
        var pRf = TreeModels.ForestRegress(xtr, ytr, xte).Select(Clamp).ToArray();
        var pGb = TreeModels.BoostRegress(xtr, ytr, xte).Select(Clamp).ToArray();

        EssModelScore Score(string key, string name, Func<int, double> f)
        {
            double err = 0, act = 0; var byF = new Dictionary<string, (double E, int N)>();
            for (var i = 0; i < test.Count; i++)
            {
                var e = Math.Abs(test[i].Y - f(i)); err += e; act += test[i].Y;
                var cur = byF.GetValueOrDefault(test[i].Flower); byF[test[i].Flower] = (cur.E + e, cur.N + 1);
            }
            return new EssModelScore(key, name, Math.Round(err / test.Count, 1), Math.Round(100 * err / act, 1), byF.ToDictionary(k => k.Key, k => Math.Round(k.Value.E / k.Value.N, 1)));
        }
        var models = new List<EssModelScore>
        {
            Score("baseline", "Baseline: same day last week", i => test[i].Baseline),
            Score("lr", "Linear regression", i => pLr[i]),
            Score("rf", "Random forest", i => pRf[i]),
            Score("gb", "Gradient boosting", i => pGb[i]),
        };
        var best = models.Skip(1).OrderBy(m => m.Mae).First();
        var improvement = Math.Round(100 * (models[0].Mae - best.Mae) / models[0].Mae, 0);

        // ---------------------------------------------------------------- worked example: roses, Sat 24 Oct (known on the evening of Fri 23 Oct)
        var exIdx = test.FindIndex(s => s.Flower == "Rose" && s.Date == new DateOnly(2026, 10, 24));
        EssExample example;
        if (exIdx >= 0)
        {
            var s = test[exIdx];
            example = new EssExample("Rose", "2026-10-24", new()
            {
                new("Sales 1 day ago (Fri 23 Oct)", s.X[0].ToString("0"), "The latest level"),
                new("Sales 7 days ago (Sat 17 Oct)", s.X[1].ToString("0"), "The last similar day"),
                new("Sales 14 days ago (Sat 10 Oct)", s.X[2].ToString("0"), "The similar day before that"),
                new("Average of last 7 days", s.X[3].ToString("0.0", CultureInfo.InvariantCulture), "The recent level without daily noise"),
                new("Average of last 28 days", s.X[4].ToString("0.0", CultureInfo.InvariantCulture), "The longer trend"),
                new("Day of week", "Saturday", "Weekend effect"),
                new("Promotion, event", s.X[^1] + s.X[^2] > 0 ? "Planned" : "None", "Known in advance because they are planned"),
            }, s.Baseline, s.Y, new() { ["lr"] = Math.Round(pLr[exIdx], 1), ["rf"] = Math.Round(pRf[exIdx], 1), ["gb"] = Math.Round(pGb[exIdx], 1) });
        }
        else example = new EssExample("Rose", "2026-10-24", new(), 0, 0, new());

        // ---------------------------------------------------------------- tomorrow's forecast (what the manager needs this evening)
        var tomorrowDate = maxD.AddDays(1);
        var (tEvent, _) = SyntheticData.EventOn(tomorrowDate);
        var tomorrow = new List<EssTomorrow>();
        foreach (var f in FlowerNames)
        {
            var x = Build(f, tomorrowDate, tEvent != null, false);
            if (x == null) continue;
            tomorrow.Add(new EssTomorrow(f, tomorrowDate.ToString("yyyy-MM-dd"), Math.Round(x[1], 0), Math.Round(Clamp(lin.Predict(x)), 0),
                Math.Round(Clamp(TreeModels.ForestRegress(xtr, ytr, new[] { x })[0]), 0), Math.Round(Clamp(TreeModels.BoostRegress(xtr, ytr, new[] { x })[0]), 0)));
        }

        var so = clean.FirstOrDefault(r => r.Flower == "Rose" && r.Date == new DateOnly(2026, 10, 30));
        var stockoutText = so is { Stockout: 1 }
            ? $"On Friday 30 October the shop sold all {so.Sold} roses it had. Demand may have been {so.Sold} or far more; the data cannot tell us - so a model trained on such days can forecast too low."
            : "Stockout days are flagged in the data.";

        return new EssResult
        {
            Overview = new EssOverview(FlowerNames.Length, raw.Count, minD.ToString("yyyy-MM-dd"), maxD.ToString("yyyy-MM-dd"), maxD.DayNumber - minD.DayNumber + 1),
            Gaps = gaps,
            Split = new SplitInfo("2025-01-01", TrainTo.ToString("yyyy-MM-dd"), TestFrom.ToString("yyyy-MM-dd"), maxD.ToString("yyyy-MM-dd"), train.Count, test.Count,
                "Train on older days, test on newer days. Events such as Diwali happen once a year, so the more years of history the better."),
            Features = FeatureNames.ToList(),
            Example = example, Models = models, BestModel = best.Name, BestImprovementPct = improvement,
            Test = test.Select((s, i) => new EssTestRow(s.Date.ToString("yyyy-MM-dd"), s.Flower, s.Y, s.Baseline, Math.Round(pLr[i], 1), Math.Round(pRf[i], 1), Math.Round(pGb[i], 1), s.Stockout)).ToList(),
            Tomorrow = tomorrow,
            Series = clean.OrderBy(r => r.Date).Select(r => new EssPoint(r.Flower, r.Date.ToString("yyyy-MM-dd"), r.Sold, r.Stockout, r.Event)).ToList(),
            Events = clean.Where(r => r.Event != null).Select(r => (r.Date, r.Event!)).Distinct().OrderBy(e => e.Date).Select(e => new EssEvent(e.Date.ToString("yyyy-MM-dd"), e.Item2)).ToList(),
            StockoutExample = stockoutText,
        };
    }
}
