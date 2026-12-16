namespace Backend.Forecasting;

public record ErrorMetrics(double Mae, double Wape);
public record DowAvg(string Day, double Avg);
public record ForecastPoint(string Date, double Actual, double Forecast, double Baseline);
public record TomorrowDto(string Flower, string Date, double Forecast, double Baseline, double Last7Avg, string Note);
public record FlowerMetrics(string Flower, ErrorMetrics Baseline, ErrorMetrics Model, double ImprovementPct);
public record EssFeatureRow(string Name, double? Value, string Meaning);
public record StockoutExample(string Date, string Flower, int Stock, int Sold, string Note);

public class EssResult
{
    public object Summary { get; set; } = new();
    public List<GapRow> Gaps { get; set; } = new();
    public string Flower { get; set; } = "";
    public List<string> Flowers { get; set; } = new();
    public List<DowAvg> DowAverages { get; set; } = new();
    public ErrorMetrics Baseline { get; set; } = new(0, 0);
    public ErrorMetrics Model { get; set; } = new(0, 0);
    public double ImprovementPct { get; set; }
    public List<FlowerMetrics> PerFlower { get; set; } = new();
    public List<ForecastPoint> Series { get; set; } = new();
    public List<TomorrowDto> Tomorrow { get; set; } = new();
    public string ExampleTitle { get; set; } = "";
    public List<EssFeatureRow> Example { get; set; } = new();
    public StockoutExample? Stockout { get; set; }
    public List<WeightDto> Weights { get; set; } = new();
    public string Conclusion { get; set; } = "";
}

/// <summary>
/// ESS use case: flower demand forecasting. Synthetic daily POS sales per flower with weekend, season and event effects;
/// cleaned, featured from past days only, split by date, ridge regression vs "same day last week".
/// </summary>
public class EssForecastService
{
    static readonly string[] DemoFlowers = { "Rose", "Marigold", "Tulip", "Lily" };
    static readonly double[] Base = { 72, 58, 44, 36 };
    static readonly double[] DowMult = { 0.86, 0.84, 0.92, 1.0, 1.2, 1.5, 1.32 }; // Mon..Sun (index 0 = Monday)
    static readonly string[] DowNames = { "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun" };
    static readonly DateTime DemoStart = new(2025, 1, 1), DemoEnd = new(2026, 11, 30);
    static readonly string[] FeatureNames = { "Sales 1 day ago", "Sales 7 days ago", "Sales 14 days ago", "Average of last 7 days", "Average of last 28 days", "Promotion", "Valentine window", "Diwali window", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun" };

    record Sale(DateTime Date, string Flower, int Units, int Stock, bool Stockout, bool Promo, bool Valentine, bool Diwali, double? Price, int? Wasted);
    class Row { public string F = ""; public DateTime D; public double[] X = Array.Empty<double>(); public double Y; public double Lag7; }
    class Pipeline
    {
        public Dictionary<string, Dictionary<DateTime, Sale>> Sales = new();
        public List<GapRow> Gaps = new();
        public Dictionary<string, double[]> W = new(), Mean = new(), Std = new();
        public List<Row> Test = new();
        public Dictionary<string, List<Row>> TestByFlower = new();
        public Dictionary<string, double[]> TestPred = new();
        public int Raw, Clean, Train;
        public List<string> Flowers = new();
        public DateTime Start, End, TrainLast, TestFirst;
        public string Source = ""; public List<string> Warnings = new();
    }

    Pipeline? _pipe; readonly object _lock = new();
    Pipeline P { get { lock (_lock) return _pipe ??= Build(Generate(), "Built-in synthetic demo data"); } }
    public string Source => P.Source;

    /// <summary>Replace the dataset with an uploaded CSV (required: date, flower, units_sold; optional: opening_stock, stockout_flag, promotion, price, units_wasted).</summary>
    public void LoadCsv(string text, string name)
    {
        var (h, rows) = CsvUtil.Read(text);
        int cd = CsvUtil.Col(h, "date", "sale_date", "day"), cf = CsvUtil.Col(h, "flower", "flower_type", "flower_name", "product", "item"), cu = CsvUtil.Col(h, "units_sold", "units", "sold", "quantity", "qty");
        int cs = CsvUtil.Col(h, "opening_stock", "stock", "stock_opening"), cso = CsvUtil.Col(h, "stockout_flag", "stockout", "stock_out"), cp = CsvUtil.Col(h, "promotion", "promo", "promotion_event", "event"), cpr = CsvUtil.Col(h, "price", "unit_price"), cw = CsvUtil.Col(h, "units_wasted", "wasted", "waste");
        if (cd < 0 || cf < 0 || cu < 0) throw new InvalidDataException("Required columns: date, flower and units_sold.");
        var raw = new List<(DateTime d, string name, Sale s)>(); int bad = 0;
        foreach (var r in rows)
        {
            if (!DateTime.TryParse(CsvUtil.Cell(r, cd), System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var d) || CsvUtil.Cell(r, cf) == "" || CsvUtil.Num(CsvUtil.Cell(r, cu)) is not { } units || units < 0) { bad++; continue; }
            d = d.Date; int u = (int)Math.Round(units);
            int stock = CsvUtil.Num(CsvUtil.Cell(r, cs)) is { } st ? (int)st : u;
            bool so = cso >= 0 ? CsvUtil.Truthy(CsvUtil.Cell(r, cso)) : false;
            var promoText = CsvUtil.Cell(r, cp).ToLowerInvariant(); bool promo = promoText != "" && promoText is not ("none" or "0" or "false" or "no" or "n");
            double? price = CsvUtil.Num(CsvUtil.Cell(r, cpr)); int? waste = CsvUtil.Num(CsvUtil.Cell(r, cw)) is { } wv ? (int)wv : null;
            var nm = CsvUtil.Cell(r, cf);
            raw.Add((d, nm, new Sale(d, nm, u, stock, so, promo, InValentine(d), InDiwali(d), price, waste)));
        }
        if (raw.Count == 0) throw new InvalidDataException("No usable rows: check the date format, flower and units_sold columns.");
        var warn = new List<string>(); if (bad > 0) warn.Add($"{bad} row(s) skipped: unreadable date, empty flower or invalid units_sold.");
        var built = Build(raw, name, warn);
        lock (_lock) _pipe = built;
    }

    public void Reset() { lock (_lock) _pipe = null; }

    public string SampleCsv()
    {
        var sb = new System.Text.StringBuilder("date,flower,units_sold,opening_stock,stockout_flag,promotion,price,units_wasted\n");
        var inv = System.Globalization.CultureInfo.InvariantCulture;
        foreach (var (d, name, s) in Generate())
            sb.Append($"{d:yyyy-MM-dd},{CsvUtil.Quote(name)},{s.Units},{s.Stock},{(s.Stockout ? 1 : 0)},{(s.Promo ? "promo" : "none")},{s.Price?.ToString(inv)},{s.Wasted}\n");
        return sb.ToString();
    }

    static bool InValentine(DateTime d) => d.Month == 2 && d.Day >= 8 && d.Day <= 14;
    static bool InDiwali(DateTime d) { foreach (var dw in new[] { new DateTime(2025, 10, 20), new DateTime(2026, 11, 8) }) if (d <= dw && d >= dw.AddDays(-5)) return true; return false; }
    static int Dow(DateTime d) => ((int)d.DayOfWeek + 6) % 7;

    static double[]? Features(Dictionary<DateTime, Sale> s, DateTime d, bool promo)
    {
        double? L(int k) => s.TryGetValue(d.AddDays(-k), out var x) ? x.Units : null;
        var l1 = L(1); var l7 = L(7); var l14 = L(14);
        if (l1 is null || l7 is null || l14 is null) return null;
        var w7 = Enumerable.Range(1, 7).Select(L).Where(x => x.HasValue).Select(x => x!.Value).ToList();
        var w28 = Enumerable.Range(1, 28).Select(L).Where(x => x.HasValue).Select(x => x!.Value).ToList();
        if (w7.Count < 4 || w28.Count < 14) return null;
        var x2 = new double[14];
        x2[0] = l1.Value; x2[1] = l7.Value; x2[2] = l14.Value; x2[3] = w7.Average(); x2[4] = w28.Average();
        x2[5] = promo ? 1 : 0; x2[6] = InValentine(d) ? 1 : 0; x2[7] = InDiwali(d) ? 1 : 0;
        int dw = Dow(d); if (dw > 0) x2[7 + dw] = 1;
        return x2;
    }

    public EssResult Run(string? flower)
    {
        var p = P; var Flowers = p.Flowers;
        var res = new EssResult { Gaps = p.Gaps, Flowers = Flowers.ToList() };
        res.Flower = flower != null && Flowers.Contains(flower, StringComparer.OrdinalIgnoreCase) ? Flowers.First(f => f.Equals(flower, StringComparison.OrdinalIgnoreCase)) : Flowers[0];

        double aeB = 0, aeM = 0, tot = 0; int n = 0;
        foreach (var f in Flowers)
        {
            var rows = p.TestByFlower[f]; var pred = p.TestPred[f];
            double b = 0, m = 0, t = 0;
            for (int i = 0; i < rows.Count; i++) { b += Math.Abs(rows[i].Y - rows[i].Lag7); m += Math.Abs(rows[i].Y - pred[i]); t += rows[i].Y; }
            aeB += b; aeM += m; tot += t; n += rows.Count;
            var bm = new ErrorMetrics(Num.Round(b / rows.Count, 1), Num.Round(100 * b / t, 1));
            var mm = new ErrorMetrics(Num.Round(m / rows.Count, 1), Num.Round(100 * m / t, 1));
            res.PerFlower.Add(new FlowerMetrics(f, bm, mm, Num.Round(100 * (b - m) / b, 0)));
        }
        res.Baseline = new(Num.Round(aeB / n, 1), Num.Round(100 * aeB / tot, 1));
        res.Model = new(Num.Round(aeM / n, 1), Num.Round(100 * aeM / tot, 1));
        res.ImprovementPct = Num.Round(100 * (aeB - aeM) / aeB, 0);
        res.Conclusion = $"Across all flowers the model's average error was {res.Model.Mae} units ({res.Model.Wape}% WAPE) against {res.Baseline.Mae} units ({res.Baseline.Wape}%) for 'same day last week': " +
            $"about {res.ImprovementPct}% smaller. Report MAE and WAPE as the main result. Stockout days are in the test period, so true demand on those days is unknown and the forecast may be low.";

        var sales = p.Sales[res.Flower];
        res.DowAverages = Enumerable.Range(0, 7).Select(i => new DowAvg(DowNames[i], Num.Round(sales.Values.Where(s => Dow(s.Date) == i).Select(s => (double)s.Units).DefaultIfEmpty(0).Average(), 0))).ToList();

        var rowsF = p.TestByFlower[res.Flower]; var predF = p.TestPred[res.Flower];
        res.Series = rowsF.Select((r, i) => new ForecastPoint(r.D.ToString("yyyy-MM-dd"), r.Y, Num.Round(predF[i], 1), r.Lag7)).ToList();
        res.Weights = p.W[res.Flower].Take(FeatureNames.Length).Select((w, i) => new WeightDto(FeatureNames[i], Num.Round(w, 2))).ToList();

        // tomorrow
        var tomorrow = p.End.AddDays(1);
        foreach (var f in Flowers)
        {
            var x = Features(p.Sales[f], tomorrow, false);
            if (x == null)
            {
                res.Tomorrow.Add(new TomorrowDto(f, tomorrow.ToString("yyyy-MM-dd"), 0, 0, 0, "No forecast: a recent day (1, 7 or 14 days ago) is missing from the data. Missing days are never filled with zero."));
                continue;
            }
            double fc = Math.Max(0, Num.PredictLinear(p.W[f], Num.Scale(x, p.Mean[f], p.Std[f])));
            res.Tomorrow.Add(new TomorrowDto(f, tomorrow.ToString("yyyy-MM-dd"), Num.Round(fc, 0), x[1], Num.Round(x[3], 0),
                $"{tomorrow:dddd}, no promotion or event planned"));
        }

        // worked feature example: the first Saturday of the test period (or its first day) predicted from the evening before
        var exDay = p.TestByFlower[res.Flower].Select(r => r.D).FirstOrDefault(d => d.DayOfWeek == DayOfWeek.Saturday);
        if (exDay == default && p.TestByFlower[res.Flower].Count > 0) exDay = p.TestByFlower[res.Flower][0].D;
        if (exDay != default && sales.TryGetValue(exDay, out var exSale))
        {
            var x = Features(sales, exDay, exSale.Promo);
            if (x != null)
            {
                string D(int k) => exDay.AddDays(-k).ToString("ddd d MMM");
                res.ExampleTitle = $"What the model knows on the evening of {exDay.AddDays(-1):dddd d MMM} when predicting {res.Flower} for {exDay:dddd d MMM}";
                res.Example = new()
                {
                    new($"Sales 1 day ago ({D(1)})", x[0], "The latest level"),
                    new($"Sales 7 days ago ({D(7)})", x[1], "The last similar day"),
                    new($"Sales 14 days ago ({D(14)})", x[2], "The similar day before that"),
                    new("Average of last 7 days", Num.Round(x[3], 1), "The recent level without daily noise"),
                    new("Average of last 28 days", Num.Round(x[4], 1), "The longer trend"),
                    new("Day of week", null, $"{exDay:dddd}: weekday effect"),
                    new("Promotion, event", null, exSale.Promo ? "Promotion planned" : "None (known in advance because they are planned)"),
                    new("Actual units sold (the target)", exSale.Units, "Not a feature: never use it to predict itself")
                };
            }
        }
        var so = sales.Values.Where(s => s.Stockout).OrderByDescending(s => s.Date).FirstOrDefault();
        if (so != null) res.Stockout = new(so.Date.ToString("yyyy-MM-dd"), res.Flower, so.Stock, so.Units,
            $"On {so.Date:dddd d MMMM yyyy} the shop opened with {so.Stock} {res.Flower.ToLower()}s and sold all {so.Units}. Demand may have been that or much more; the data cannot tell us. A model trained on such days can forecast too low.");

        res.Summary = new
        {
            end = p.End.ToString("d MMM yyyy"), source = p.Source, warnings = p.Warnings, flowers = Flowers.Count, rawRows = p.Raw, cleanedRows = p.Clean, trainRows = p.Train, testRows = n,
            train = $"{p.Start:d MMM yyyy} to {p.TrainLast:d MMM yyyy}", test = $"{p.TestFirst:d MMM yyyy} to {p.End:d MMM yyyy}", target = "units_sold for the day being predicted",
            stockoutDays = p.Sales.Values.Sum(d => d.Values.Count(s => s.Stockout))
        };
        return res;
    }

    // ---------------------------------------------------------------- data generation and pipeline
    static double Gauss(Random r) => Math.Sqrt(-2 * Math.Log(1 - r.NextDouble())) * Math.Cos(2 * Math.PI * r.NextDouble());

    static readonly Dictionary<string, string[]> Variants = new()
    {
        ["Rose"] = new[] { "rose", "ROSE ", "Rosee" }, ["Marigold"] = new[] { "marigold", "Marigld" },
        ["Tulip"] = new[] { "Tulips", "tulip" }, ["Lily"] = new[] { "lily", "Lilly" }
    };
    static List<(DateTime d, string name, Sale s)> Generate()
    {
        var rnd = new Random(2026);
        var rawRows = new List<(DateTime d, string name, Sale s)>();
        int days = (int)(DemoEnd - DemoStart).TotalDays + 1;
        for (int fi = 0; fi < DemoFlowers.Length; fi++)
        {
            string f = DemoFlowers[fi];
            for (int i = 0; i < days; i++)
            {
                var d = DemoStart.AddDays(i);
                bool val = InValentine(d), diw = InDiwali(d), promo = rnd.NextDouble() < 0.05;
                double ev = 1;
                if (f == "Rose" && val) ev = d.Day == 14 ? 2.3 : 1.0 + 0.12 * (d.Day - 7);
                if (f == "Marigold" && diw)
                {
                    var dwDay = d.Year == 2025 ? new DateTime(2025, 10, 20) : new DateTime(2026, 11, 8);
                    ev = 2.3 - 0.2 * (int)(dwDay - d).TotalDays; // builds up to Diwali itself
                }
                double season = 1 + 0.06 * Math.Sin(2 * Math.PI * (d.DayOfYear - 80) / 365.0);
                double trend = 1 + 0.13 * i / days;
                double expected = Base[fi] * DowMult[Dow(d)] * season * trend * ev * (promo ? 1.15 : 1);
                double demand = expected * (1 + 0.08 * Gauss(rnd));
                int stock = (int)Math.Round(expected * (1.22 + 0.12 * Gauss(rnd)));
                int sold = (int)Math.Round(Math.Min(demand, stock)); bool so = demand > stock;
                double? price = rnd.NextDouble() < 0.03 ? null : Math.Round(10 + Fi(fi) + Gauss(rnd) * 0.3, 2);
                int? waste = rnd.NextDouble() < 0.03 ? null : (int)Math.Round(Math.Max(0, stock - sold) * 0.4);
                var sale = new Sale(d, f, Math.Max(0, sold), Math.Max(0, stock), so, promo, val, diw, price, waste);
                if (rnd.NextDouble() < 0.01) continue; // missing date
                string name = rnd.NextDouble() < 0.015 ? Variants[f][rnd.Next(Variants[f].Length)] : f;
                rawRows.Add((d, name, sale));
                if (rnd.NextDouble() < 0.005) rawRows.Add((d, name, sale)); // duplicate
            }
        }

        return rawRows;
    }

    /// <summary>Merges near-duplicate spellings: same first three letters => the most frequent spelling wins.</summary>
    static Dictionary<string, string> CanonMap(IEnumerable<string> names)
    {
        var map = new Dictionary<string, string>();
        foreach (var g in names.Select(n => n.Trim()).GroupBy(n => new string(n.ToLowerInvariant().Where(char.IsLetter).Take(3).ToArray())))
        {
            var best = g.GroupBy(x => x).OrderByDescending(x => x.Count()).ThenBy(x => x.Key, StringComparer.Ordinal).First().Key;
            foreach (var n in g.Distinct()) map[n] = best;
        }
        return map;
    }

    static Pipeline Build(List<(DateTime d, string name, Sale s)> rawRows, string source, List<string>? warnings = null)
    {
        var start = rawRows.Min(r => r.d); var end = rawRows.Max(r => r.d);
        int days = (int)(end - start).TotalDays + 1;
        if (days < 60) throw new InvalidDataException("Need at least 60 days of sales to build 28-day features and a test period.");
        int testDays = Math.Max(7, Math.Min(90, days / 6));
        var pipe = new Pipeline { Raw = rawRows.Count, Start = start, End = end, TestFirst = end.AddDays(-testDays), Source = source, Warnings = warnings ?? new() };
        pipe.TrainLast = pipe.TestFirst.AddDays(-1);
        var canon = CanonMap(rawRows.Select(r => r.name));
        int spellings = rawRows.Count(r => canon[r.name.Trim()] != r.name);
        var distinct = rawRows.Select(r => (r.d, f: canon[r.name.Trim()], r.s)).GroupBy(r => (r.d, r.f)).Select(g => g.First()).ToList();
        int dupes = rawRows.Count - distinct.Count;
        pipe.Clean = distinct.Count;
        var flowers = distinct.GroupBy(r => r.f).OrderByDescending(g => g.Sum(x => x.s.Units)).Select(g => g.Key).ToList();
        foreach (var f in flowers) pipe.Sales[f] = distinct.Where(r => r.f == f).ToDictionary(r => r.d, r => r.s);
        int missingDates = flowers.Sum(f => days - pipe.Sales[f].Count);
        int missingPriceWaste = distinct.Count(r => r.s.Price == null || r.s.Wasted == null);
        int stockouts = distinct.Count(r => r.s.Stockout);
        pipe.Gaps = new()
        {
            new("Both", "Duplicate rows", dupes, "The same record is counted twice", "Removed the extra copy"),
            new("ESS", "Different spellings of one flower", spellings, "One flower is split into several", "Standardised the names"),
            new("ESS", "Missing dates", missingDates, "Closed shop and lost data look the same", "Not filled with zero; rows needing them are skipped"),
            new("ESS", "Missing price or waste", missingPriceWaste, "The model loses useful context", "Counted and left blank; not used as required features"),
            new("ESS", "Stockouts", stockouts, "Sales show what was available, not what customers wanted", "Flagged these days and stated the limitation")
        };

        // ---- features from past days only, split by date, ridge regression per flower
        foreach (var f in flowers)
        {
            var s = pipe.Sales[f]; var train = new List<Row>(); var test = new List<Row>();
            foreach (var sale in s.Values.OrderBy(x => x.Date))
            {
                var x = Features(s, sale.Date, sale.Promo);
                if (x == null) continue;
                var r = new Row { F = f, D = sale.Date, X = x, Y = sale.Units, Lag7 = x[1] };
                if (sale.Date <= pipe.TrainLast) train.Add(r); else if (sale.Date >= pipe.TestFirst) test.Add(r);
            }
            if (train.Count < 20 || test.Count < 3) { pipe.Warnings.Add($"{f} skipped: not enough usable days after cleaning (train {train.Count}, test {test.Count})."); continue; }
            pipe.Flowers.Add(f);
            var xs = train.Select(r => r.X).ToArray();
            var (mean, std) = Num.Fit(xs);
            pipe.Mean[f] = mean; pipe.Std[f] = std;
            pipe.W[f] = Num.TrainRidge(xs.Select(r => Num.Scale(r, mean, std)).ToArray(), train.Select(r => r.Y).ToArray(), 1.0);
            pipe.TestByFlower[f] = test;
            pipe.TestPred[f] = test.Select(r => Num.PredictLinear(pipe.W[f], Num.Scale(r.X, mean, std))).ToArray();
            pipe.Train += train.Count; pipe.Test.AddRange(test);
        }
        if (pipe.Flowers.Count == 0) throw new InvalidDataException("No flower has enough history to train and test a model.");
        return pipe;
    }

    static double Fi(int i) => i * 2.5;
}
