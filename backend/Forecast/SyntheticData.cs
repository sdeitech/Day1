using System.Globalization;
using System.Text;

namespace Backend.Forecast;

/// <summary>
/// SYNTHETIC training files (no real patients or sales). Both are deliberately messy: they contain the data gaps described
/// in the assignment (duplicates, missed readings, impossible values, replaced devices, spelling variants, missing dates,
/// missing price/waste/event values and stockouts) so the cleaning step has something real to find.
/// </summary>
public static class SyntheticData
{
    static double Normal(Random r)
    {
        var u1 = 1.0 - r.NextDouble(); var u2 = r.NextDouble();
        return Math.Sqrt(-2.0 * Math.Log(u1)) * Math.Cos(2.0 * Math.PI * u2);
    }

    // =============================================================== HSS: remote patient monitoring
    // P003, 1-12 October: hand-written so the worked example of the assignment can be reproduced exactly.
    static readonly Dictionary<int, (double Hr, double Sbp, double Spo2)> P003 = new()
    {
        [1] = (85.0, 134.0, 95.5), [2] = (85.5, 134.5, 95.4), [3] = (86.0, 135.0, 95.2), [4] = (86.5, 136.0, 94.9),
        [5] = (87.0, 137.0, 94.6), [6] = (88.0, 138.0, 94.4), [7] = (88.5, 139.5, 94.0), [8] = (90.0, 140.2, 93.8),
        [9] = (90.7, 141.0, 93.2), [10] = (96.7, 148.0, 92.7), [11] = (99.0, 153.0, 91.2), [12] = (101.0, 158.0, 90.6),
    };

    public static List<HssRaw> GenerateHss()
    {
        var rng = new Random(42);
        var start = new DateTime(2026, 9, 1);
        const int days = 91;                              // 1 Sep - 30 Nov 2026
        var rows = new List<HssRaw>();
        var replaced = new HashSet<int>(Enumerable.Range(1, 40).Where(p => p != 3).OrderBy(_ => rng.Next()).Take(6));

        for (var p = 1; p <= 40; p++)
        {
            var id = $"P{p:000}";
            var age = 45 + rng.Next(0, 41);
            var fragile = p % 4 == 1 || p == 3;           // a quarter of the patients live close to their limits
            var baseHr = 62 + rng.NextDouble() * 26;
            var baseSbp = fragile ? 131 + rng.NextDouble() * 12 : 110 + rng.NextDouble() * 26;
            var baseSpo2 = fragile ? 93.7 + rng.NextDouble() * 1.2 : 95.0 + rng.NextDouble() * 2.4;

            var episodes = new List<(int Start, int Len, double Sev)>();
            var d0 = rng.Next(3, 18);
            while (d0 < 86) { var len = rng.Next(4, 8); episodes.Add((d0, len, 0.85 + rng.NextDouble() * 0.7)); d0 += len + 3 + rng.Next(9, 22); }

            double Effect(int i)
            {
                double best = 0;
                foreach (var (s, len, sev) in episodes)
                {
                    double e = 0;
                    if (i >= s && i <= s + len) e = Math.Pow((i - s + 1.0) / (len + 1), 1.3);
                    else if (i == s + len + 1) e = 0.45;
                    else if (i == s + len + 2) e = 0.15;
                    best = Math.Max(best, e * sev);
                }
                return best;
            }

            var replaceDay = replaced.Contains(p) ? 40 + rng.Next(0, 35) : int.MaxValue;

            for (var i = 0; i < days; i++)
            {
                var date = start.AddDays(i);
                var isHero = p == 3 && date.Month == 10 && date.Day <= 12;
                if (!isHero && rng.NextDouble() < 0.025) continue;                 // no readings at all that day

                var e = Effect(i);
                var hr = baseHr + 14 * e; var sbp = baseSbp + 34 * e; var spo2 = baseSpo2 - 4.2 * e;
                for (var k = 0; k < 3; k++)
                {
                    var hour = k == 0 ? 8 : k == 1 ? 14 : 20;
                    var t = date.AddHours(hour).AddMinutes(rng.Next(0, 50));
                    double rh, rs, ro;
                    if (isHero)
                    {
                        var h = P003[date.Day];
                        var off = (k - 1) * 0.3;                                    // -0.3, 0, +0.3: the daily mean is exactly the hand-written value
                        rh = Math.Round(h.Hr + off, 1); rs = Math.Round(h.Sbp + off, 1); ro = Math.Round(h.Spo2 - off, 1);
                    }
                    else
                    {
                        rh = Math.Round(hr + (k == 1 ? 3 : k == 0 ? -2 : 0) + 2.2 * Normal(rng), 1);
                        rs = Math.Round(sbp + (k == 0 ? 3 : 0) + 3.5 * Normal(rng), 1);
                        ro = Math.Round(Math.Min(99.5, spo2 + 0.55 * Normal(rng)), 1);
                    }
                    var device = $"DV-{p:000}" + (i >= replaceDay ? "-B" : "-A");
                    if (i >= replaceDay && !isHero) { rh += 2.5; ro = Math.Round(ro - 1.1, 1); }   // a new device reads a little differently
                    double? vh = rh, vs = rs, vo = ro;

                    if (!isHero)
                    {
                        if (rng.NextDouble() < 0.04) { vh = vs = vo = null; }                      // reading missed: blank values
                        else if (rng.NextDouble() < 0.005)                                         // impossible value
                        {
                            switch (rng.Next(3)) { case 0: vo = rng.Next(2) == 0 ? 0 : 255; break; case 1: vh = rng.Next(2) == 0 ? 0 : 310; break; default: vs = 400; break; }
                        }
                    }
                    var row = new HssRaw(id, t, device, vh, vs, vo, age, rng.NextDouble() < 0.5 ? Math.Round(95 + 40 * rng.NextDouble(), 0) : null, k == 2 ? rng.Next(1500, 9000) : null);
                    rows.Add(row);
                    if (!isHero && rng.NextDouble() < 0.008) rows.Add(row);                       // exact duplicate row
                }
            }
        }
        return rows.OrderBy(r => r.PatientId).ThenBy(r => r.Time).ToList();
    }

    public static string HssCsv(List<HssRaw> rows)
    {
        var sb = new StringBuilder("patient_id,timestamp,device_id,heart_rate,systolic_bp,spo2,age,glucose,steps\n");
        string N(double? v) => v is double d ? d.ToString(CultureInfo.InvariantCulture) : "";
        foreach (var r in rows)
            sb.Append(r.PatientId).Append(',').Append(r.Time.ToString("yyyy-MM-dd HH:mm")).Append(',').Append(r.DeviceId).Append(',')
              .Append(N(r.HeartRate)).Append(',').Append(N(r.SystolicBp)).Append(',').Append(N(r.Spo2)).Append(',').Append(r.Age).Append(',')
              .Append(N(r.Glucose)).Append(',').Append(r.Steps?.ToString() ?? "").Append('\n');
        return sb.ToString();
    }

    // =============================================================== ESS: flower demand
    public static readonly string[] Flowers = { "Rose", "Marigold", "Jasmine", "Lily", "Gerbera" };
    static readonly (double Demand, double Price)[] FlowerBase = { (85, 12), (120, 6), (60, 9), (40, 22), (35, 15) };

    /// <summary>Calendar of planned events (known in advance, so they may be used as features).</summary>
    public static readonly (DateOnly From, DateOnly To, string Name, double[] Mult)[] Events =
    {
        // multipliers by flower: Rose, Marigold, Jasmine, Lily, Gerbera
        (new(2025, 2, 12), new(2025, 2, 14), "Valentine's Day", new[] { 2.4, 1.0, 1.0, 1.3, 1.2 }),
        (new(2026, 2, 12), new(2026, 2, 14), "Valentine's Day", new[] { 2.4, 1.0, 1.0, 1.3, 1.2 }),
        (new(2025, 5, 10), new(2025, 5, 11), "Mother's Day", new[] { 1.5, 1.0, 1.0, 1.3, 1.6 }),
        (new(2026, 5, 9), new(2026, 5, 10), "Mother's Day", new[] { 1.5, 1.0, 1.0, 1.3, 1.6 }),
        (new(2025, 10, 18), new(2025, 10, 20), "Diwali", new[] { 1.2, 3.2, 1.7, 1.0, 1.0 }),
        (new(2026, 11, 6), new(2026, 11, 8), "Diwali", new[] { 1.2, 3.2, 1.7, 1.0, 1.0 }),
    };

    static readonly double[] Dow = { 1.2, 0.88, 0.85, 0.9, 0.95, 1.0, 1.3 };   // Sunday..Saturday

    public static (string? Name, double[] Mult) EventOn(DateOnly d)
    {
        foreach (var e in Events) if (d >= e.From && d <= e.To) return (e.Name, e.Mult);
        return (null, new[] { 1.0, 1.0, 1.0, 1.0, 1.0 });
    }

    public static List<EssRaw> GenerateEss()
    {
        var rng = new Random(2025);
        var from = new DateOnly(2025, 1, 1); var to = new DateOnly(2026, 11, 30);
        var total = to.DayNumber - from.DayNumber;
        var missingDates = new HashSet<DateOnly>(Enumerable.Range(0, 9).Select(_ => from.AddDays(rng.Next(20, total - 5))));
        var rows = new List<EssRaw>();
        string[][] variants =
        {
            new[] { "rose", "ROSE", "Roses", "Rosee" }, new[] { "marigold", "Marigolds", "MARIGOLD", "Mari gold" },
            new[] { "jasmine", "Jasmin", "JASMINE" }, new[] { "lily", "Lilly", "LILY", "Lilies" }, new[] { "gerbera", "Gerbara", "GERBERA" },
        };

        for (var di = 0; di <= total; di++)
        {
            var date = from.AddDays(di);
            if (missingDates.Contains(date)) continue;
            var (evName, mult) = EventOn(date);
            var dow = Dow[(int)date.DayOfWeek];
            var trend = 1 + 0.25 * di / total;
            for (var f = 0; f < Flowers.Length; f++)
            {
                var promo = rng.NextDouble() < 0.04;
                var expected = FlowerBase[f].Demand * trend * dow * mult[f] * (promo ? 1.3 : 1.0);
                var demand = expected * (1 + 0.06 * Normal(rng));
                var stock = (int)Math.Round(expected * (1.0 + 0.25 * rng.NextDouble()));
                var sold = (int)Math.Round(Math.Min(demand, stock));
                var stockout = demand > stock ? 1 : 0;
                var waste = (int)Math.Round(Math.Max(0, stock - sold) * 0.7);
                var price = FlowerBase[f].Price * (date >= new DateOnly(2025, 7, 1) ? 1.08 : 1.0);
                string name = rng.NextDouble() < 0.06 ? variants[f][rng.Next(variants[f].Length)] : Flowers[f];

                string? recordedEvent = evName != null && rng.NextDouble() < 0.6 ? evName : null;   // some known events were never written down
                var row = new EssRaw(date, name, Math.Max(0, sold), rng.NextDouble() < 0.02 ? null : stock, stockout,
                    rng.NextDouble() < 0.03 ? null : Math.Round(price, 2), rng.NextDouble() < 0.03 ? null : waste, promo ? "Promo" : null, recordedEvent);
                rows.Add(row);
                if (rng.NextDouble() < 0.004) rows.Add(row);                                        // duplicate row
            }
        }

        // ---- worked example of the assignment: roses around Fri 23 Oct 2026 and the stockout of Fri 30 Oct 2026
        void SetRose(DateOnly d, int sold, int stock)
        {
            for (var i = 0; i < rows.Count; i++)
                if (rows[i].Date == d && rows[i].Flower.StartsWith("ros", StringComparison.OrdinalIgnoreCase))
                    rows[i] = rows[i] with { Flower = "Rose", UnitsSold = sold, OpeningStock = stock, StockoutFlag = sold >= stock ? 1 : 0, UnitsWasted = Math.Max(0, stock - sold), Promotion = null };
        }
        SetRose(new(2026, 10, 10), 115, 125); SetRose(new(2026, 10, 17), 101, 112);
        var mid = new[] { 70, 75, 78, 84, 84 };
        for (var i = 0; i < 5; i++) SetRose(new(2026, 10, 18 + i), mid[i], mid[i] + 9);
        SetRose(new(2026, 10, 23), 79, 88); SetRose(new(2026, 10, 24), 92, 105); SetRose(new(2026, 10, 30), 105, 105);

        return rows.OrderBy(r => r.Date).ThenBy(r => r.Flower).ToList();
    }

    public static string EssCsv(List<EssRaw> rows)
    {
        var sb = new StringBuilder("date,flower_type,units_sold,opening_stock,stockout_flag,price,units_wasted,promotion,event\n");
        foreach (var r in rows)
            sb.Append(r.Date.ToString("yyyy-MM-dd")).Append(',').Append(r.Flower).Append(',').Append(r.UnitsSold).Append(',').Append(r.OpeningStock?.ToString() ?? "").Append(',')
              .Append(r.StockoutFlag).Append(',').Append(r.Price?.ToString(CultureInfo.InvariantCulture) ?? "").Append(',').Append(r.UnitsWasted?.ToString() ?? "").Append(',')
              .Append(r.Promotion ?? "").Append(',').Append(r.Event?.Replace(",", "") ?? "").Append('\n');
        return sb.ToString();
    }
}
