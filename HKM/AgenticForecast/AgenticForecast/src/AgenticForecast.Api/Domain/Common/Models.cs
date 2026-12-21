namespace AgenticForecast.Api.Domain.Common;

/// <summary>Scales each feature using the TRAINING rows only, so test data never leaks into the scaling.</summary>
public sealed class Standardizer
{
    private double[] _mean = [];
    private double[] _std = [];

    public static Standardizer Fit(IReadOnlyList<double[]> rows)
    {
        var n = rows[0].Length;
        var s = new Standardizer { _mean = new double[n], _std = new double[n] };
        for (var j = 0; j < n; j++)
        {
            var col = rows.Select(r => r[j]).ToArray();
            var mean = col.Average();
            var std = Math.Sqrt(col.Sum(v => (v - mean) * (v - mean)) / col.Length);
            s._mean[j] = mean;
            s._std[j] = std < 1e-9 ? 1 : std;
        }
        return s;
    }

    public double[] Transform(double[] x)
    {
        var z = new double[x.Length];
        for (var j = 0; j < x.Length; j++) z[j] = (x[j] - _mean[j]) / _std[j];
        return z;
    }
}

/// <summary>
/// Logistic regression: gives each feature a weight, adds them up and turns the total into a probability.
/// Trained with gradient descent, L2 penalty and class weights (risk days are rare).
/// </summary>
public sealed class LogisticRegression
{
    public double[] Weights { get; private set; } = [];
    public double Bias { get; private set; }
    private Standardizer _scaler = null!;

    public static LogisticRegression Train(IReadOnlyList<double[]> x, IReadOnlyList<int> y,
        int epochs = 600, double learningRate = 0.1, double l2 = 0.01, bool balanceClasses = true)
    {
        var model = new LogisticRegression { _scaler = Standardizer.Fit(x) };
        var z = x.Select(model._scaler.Transform).ToArray();
        var n = z.Length;
        var d = z[0].Length;
        var w = new double[d];
        double b = 0;

        var pos = Math.Max(1, y.Count(v => v == 1));
        var neg = Math.Max(1, n - pos);
        var wPos = balanceClasses ? n / (2.0 * pos) : 1;
        var wNeg = balanceClasses ? n / (2.0 * neg) : 1;

        for (var epoch = 0; epoch < epochs; epoch++)
        {
            var gw = new double[d];
            double gb = 0;
            for (var i = 0; i < n; i++)
            {
                var p = Sigmoid(Dot(w, z[i]) + b);
                var err = (p - y[i]) * (y[i] == 1 ? wPos : wNeg);
                for (var j = 0; j < d; j++) gw[j] += err * z[i][j];
                gb += err;
            }
            for (var j = 0; j < d; j++) w[j] -= learningRate * (gw[j] / n + l2 * w[j]);
            b -= learningRate * gb / n;
        }

        model.Weights = w;
        model.Bias = b;
        return model;
    }

    public double PredictProbability(double[] x) => Sigmoid(Dot(Weights, _scaler.Transform(x)) + Bias);

    private static double Sigmoid(double v) => 1 / (1 + Math.Exp(-v));
    private static double Dot(double[] a, double[] b) { double s = 0; for (var i = 0; i < a.Length; i++) s += a[i] * b[i]; return s; }
}

/// <summary>
/// Linear (ridge) regression: gives each feature a weight and adds them up.
/// Solved exactly with the normal equations.
/// </summary>
public sealed class LinearRegression
{
    public double[] Weights { get; private set; } = [];
    public double Bias { get; private set; }
    private Standardizer _scaler = null!;

    public static LinearRegression Train(IReadOnlyList<double[]> x, IReadOnlyList<double> y, double ridge = 1.0)
    {
        var model = new LinearRegression { _scaler = Standardizer.Fit(x) };
        var z = x.Select(model._scaler.Transform).ToArray();
        var d = z[0].Length + 1; // +1 for bias
        var a = new double[d, d];
        var rhs = new double[d];

        for (var i = 0; i < z.Length; i++)
        {
            var row = new double[d];
            row[0] = 1;
            Array.Copy(z[i], 0, row, 1, d - 1);
            for (var r = 0; r < d; r++)
            {
                rhs[r] += row[r] * y[i];
                for (var c = 0; c < d; c++) a[r, c] += row[r] * row[c];
            }
        }
        for (var k = 1; k < d; k++) a[k, k] += ridge; // do not penalise the bias

        var beta = Solve(a, rhs);
        model.Bias = beta[0];
        model.Weights = beta[1..];
        return model;
    }

    public double Predict(double[] x)
    {
        var z = _scaler.Transform(x);
        var s = Bias;
        for (var j = 0; j < z.Length; j++) s += Weights[j] * z[j];
        return s;
    }

    /// <summary>Gaussian elimination with partial pivoting.</summary>
    private static double[] Solve(double[,] a, double[] b)
    {
        var n = b.Length;
        var m = (double[,])a.Clone();
        var v = (double[])b.Clone();
        for (var col = 0; col < n; col++)
        {
            var pivot = col;
            for (var r = col + 1; r < n; r++) if (Math.Abs(m[r, col]) > Math.Abs(m[pivot, col])) pivot = r;
            if (pivot != col)
            {
                for (var c = 0; c < n; c++) (m[col, c], m[pivot, c]) = (m[pivot, c], m[col, c]);
                (v[col], v[pivot]) = (v[pivot], v[col]);
            }
            var diag = Math.Abs(m[col, col]) < 1e-12 ? 1e-12 : m[col, col];
            for (var r = col + 1; r < n; r++)
            {
                var f = m[r, col] / diag;
                if (f == 0) continue;
                for (var c = col; c < n; c++) m[r, c] -= f * m[col, c];
                v[r] -= f * v[col];
            }
        }
        var x = new double[n];
        for (var r = n - 1; r >= 0; r--)
        {
            var s = v[r];
            for (var c = r + 1; c < n; c++) s -= m[r, c] * x[c];
            x[r] = s / (Math.Abs(m[r, r]) < 1e-12 ? 1e-12 : m[r, r]);
        }
        return x;
    }
}
