using Microsoft.ML;
using Microsoft.ML.Data;
using Microsoft.ML.Trainers.FastTree;

namespace Backend.Forecast;

/// <summary>Standardises features with the TRAINING mean / std only (never the whole file - that would be leakage).</summary>
public sealed class Scaler
{
    public double[] Mean { get; }
    public double[] Std { get; }

    public Scaler(double[][] x)
    {
        var d = x[0].Length;
        Mean = new double[d]; Std = new double[d];
        foreach (var r in x) for (var j = 0; j < d; j++) Mean[j] += r[j];
        for (var j = 0; j < d; j++) Mean[j] /= x.Length;
        foreach (var r in x) for (var j = 0; j < d; j++) Std[j] += (r[j] - Mean[j]) * (r[j] - Mean[j]);
        for (var j = 0; j < d; j++) { Std[j] = Math.Sqrt(Std[j] / x.Length); if (Std[j] < 1e-9) Std[j] = 1; }
    }

    public double[] Apply(double[] r) { var o = new double[r.Length]; for (var j = 0; j < r.Length; j++) o[j] = (r[j] - Mean[j]) / Std[j]; return o; }
}

/// <summary>Logistic regression: each feature gets a weight, the weighted total becomes a probability. Trained by gradient descent.</summary>
public sealed class LogisticModel
{
    readonly Scaler _s;
    public double[] Weights { get; }
    public double Bias { get; private set; }

    LogisticModel(Scaler s, int d) { _s = s; Weights = new double[d]; }

    /// <param name="balanced">give the rare class (risk days) a larger weight so the model does not just say "no risk" every time</param>
    public static LogisticModel Fit(double[][] x, int[] y, bool balanced = true, int iterations = 700, double lr = 0.25, double l2 = 0.005)
    {
        var s = new Scaler(x);
        var z = x.Select(s.Apply).ToArray();
        var m = new LogisticModel(s, x[0].Length);
        double pos = y.Count(v => v == 1), neg = y.Length - pos;
        double wPos = balanced && pos > 0 ? neg / pos : 1, wNeg = 1;
        double sumW = pos * wPos + neg * wNeg;
        var d = x[0].Length;
        var grad = new double[d];
        for (var it = 0; it < iterations; it++)
        {
            Array.Clear(grad); double gb = 0;
            for (var i = 0; i < z.Length; i++)
            {
                var p = Sigmoid(m.Bias + Dot(m.Weights, z[i]));
                var w = y[i] == 1 ? wPos : wNeg;
                var e = (p - y[i]) * w;
                for (var j = 0; j < d; j++) grad[j] += e * z[i][j];
                gb += e;
            }
            for (var j = 0; j < d; j++) m.Weights[j] -= lr * (grad[j] / sumW + l2 * m.Weights[j]);
            m.Bias -= lr * gb / sumW;
        }
        return m;
    }

    public double Proba(double[] x) => Sigmoid(Bias + Dot(Weights, _s.Apply(x)));
    /// <summary>Contribution of each feature to the score for this row (standardised value x weight): used to explain a flag.</summary>
    public double[] Contributions(double[] x) { var z = _s.Apply(x); return z.Select((v, j) => v * Weights[j]).ToArray(); }

    static double Dot(double[] a, double[] b) { double s = 0; for (var i = 0; i < a.Length; i++) s += a[i] * b[i]; return s; }
    static double Sigmoid(double v) => 1 / (1 + Math.Exp(-v));
}

/// <summary>Linear regression with a tiny ridge penalty (closed form): each feature gets a weight and the weighted values are added up.</summary>
public sealed class LinearModel
{
    readonly Scaler _s;
    readonly double[] _w;
    readonly double _intercept;

    LinearModel(Scaler s, double[] w, double intercept) { _s = s; _w = w; _intercept = intercept; }

    public static LinearModel Fit(double[][] x, double[] y, double lambda = 1.0)
    {
        var s = new Scaler(x);
        var z = x.Select(s.Apply).ToArray();
        var d = x[0].Length; var mean = y.Average();
        var a = new double[d, d + 1];
        for (var i = 0; i < z.Length; i++)
            for (var p = 0; p < d; p++)
            {
                for (var q = 0; q < d; q++) a[p, q] += z[i][p] * z[i][q];
                a[p, d] += z[i][p] * (y[i] - mean);
            }
        for (var p = 0; p < d; p++) a[p, p] += lambda;
        // Gauss-Jordan elimination
        for (var c = 0; c < d; c++)
        {
            var piv = c;
            for (var r = c + 1; r < d; r++) if (Math.Abs(a[r, c]) > Math.Abs(a[piv, c])) piv = r;
            if (piv != c) for (var k = 0; k <= d; k++) (a[c, k], a[piv, k]) = (a[piv, k], a[c, k]);
            var div = a[c, c];
            for (var k = c; k <= d; k++) a[c, k] /= div;
            for (var r = 0; r < d; r++)
            {
                if (r == c) continue;
                var f = a[r, c];
                if (f == 0) continue;
                for (var k = c; k <= d; k++) a[r, k] -= f * a[c, k];
            }
        }
        var w = new double[d];
        for (var j = 0; j < d; j++) w[j] = a[j, d];
        return new LinearModel(s, w, mean);
    }

    public double Predict(double[] x) { var z = _s.Apply(x); double v = _intercept; for (var j = 0; j < z.Length; j++) v += z[j] * _w[j]; return v; }
}

/// <summary>Random forest and gradient boosting (ML.NET FastForest / FastTree): many small decision trees combined.</summary>
public static class TreeModels
{
    static readonly MLContext Ctx = new(seed: 7);

    sealed class Row { public float[] Features { get; set; } = Array.Empty<float>(); public float Label { get; set; } }
    sealed class BinRow { public float[] Features { get; set; } = Array.Empty<float>(); public bool Label { get; set; } }
    sealed class BinOut { public float Probability { get; set; } }
    sealed class BinScore { public float Score { get; set; } }
    sealed class RegOut { public float Score { get; set; } }

    static IDataView Load<T>(IEnumerable<T> rows, int dim) where T : class
    {
        var schema = SchemaDefinition.Create(typeof(T));
        schema["Features"].ColumnType = new VectorDataViewType(NumberDataViewType.Single, dim);
        return Ctx.Data.LoadFromEnumerable(rows, schema);
    }

    static float[] F(double[] r) => r.Select(v => (float)v).ToArray();

    public static double[] ForestProba(double[][] xtr, int[] ytr, double[][] xte)
    {
        var d = xtr[0].Length;
        var tr = Load(xtr.Select((r, i) => new BinRow { Features = F(r), Label = ytr[i] == 1 }), d);
        var model = Ctx.BinaryClassification.Trainers.FastForest(new FastForestBinaryTrainer.Options { NumberOfTrees = 200, NumberOfLeaves = 8, MinimumExampleCountPerLeaf = 25, FeatureFraction = 0.6 }).Fit(tr);
        return Probas(model.Transform(Load(xte.Select(r => new BinRow { Features = F(r) }), d)));
    }

    public static double[] BoostProba(double[][] xtr, int[] ytr, double[][] xte)
    {
        var d = xtr[0].Length;
        var tr = Load(xtr.Select((r, i) => new BinRow { Features = F(r), Label = ytr[i] == 1 }), d);
        var model = Ctx.BinaryClassification.Trainers.FastTree(new FastTreeBinaryTrainer.Options { NumberOfTrees = 120, NumberOfLeaves = 10, LearningRate = 0.1, MinimumExampleCountPerLeaf = 10 }).Fit(tr);
        return Probas(model.Transform(Load(xte.Select(r => new BinRow { Features = F(r) }), d)));
    }

    /// <summary>FastTree is calibrated (Probability); the random forest only gives a score, which is already the average of its trees (0..1).</summary>
    static double[] Probas(IDataView scored) =>
        scored.Schema.GetColumnOrNull("Probability") != null
            ? Ctx.Data.CreateEnumerable<BinOut>(scored, reuseRowObject: false).Select(o => (double)o.Probability).ToArray()
            : Ctx.Data.CreateEnumerable<BinScore>(scored, reuseRowObject: false).Select(o => Math.Clamp((double)o.Score, 0, 1)).ToArray();

    public static double[] ForestRegress(double[][] xtr, double[] ytr, double[][] xte)
    {
        var d = xtr[0].Length;
        var tr = Load(xtr.Select((r, i) => new Row { Features = F(r), Label = (float)ytr[i] }), d);
        var model = Ctx.Regression.Trainers.FastForest(new FastForestRegressionTrainer.Options { NumberOfTrees = 200, NumberOfLeaves = 24, MinimumExampleCountPerLeaf = 5 }).Fit(tr);
        return Scores(model.Transform(Load(xte.Select(r => new Row { Features = F(r) }), d)));
    }

    public static double[] BoostRegress(double[][] xtr, double[] ytr, double[][] xte)
    {
        var d = xtr[0].Length;
        var tr = Load(xtr.Select((r, i) => new Row { Features = F(r), Label = (float)ytr[i] }), d);
        var model = Ctx.Regression.Trainers.FastTree(new FastTreeRegressionTrainer.Options { NumberOfTrees = 200, NumberOfLeaves = 12, LearningRate = 0.08, MinimumExampleCountPerLeaf = 8 }).Fit(tr);
        return Scores(model.Transform(Load(xte.Select(r => new Row { Features = F(r) }), d)));
    }

    static double[] Scores(IDataView scored) => Ctx.Data.CreateEnumerable<RegOut>(scored, reuseRowObject: false).Select(o => (double)o.Score).ToArray();
}
