namespace Backend.Forecasting;

/// <summary>Small dependency-free numeric helpers: standardisation, logistic regression, ridge regression.</summary>
public static class Num
{
    public static double Mean(IEnumerable<double> v) { var l = v as IList<double> ?? v.ToList(); return l.Count == 0 ? 0 : l.Average(); }

    public static (double[] mean, double[] std) Fit(double[][] x)
    {
        int k = x[0].Length;
        var mean = new double[k]; var std = new double[k];
        for (int j = 0; j < k; j++)
        {
            mean[j] = x.Average(r => r[j]);
            double var = x.Average(r => (r[j] - mean[j]) * (r[j] - mean[j]));
            std[j] = Math.Sqrt(var) < 1e-9 ? 1 : Math.Sqrt(var);
        }
        return (mean, std);
    }

    public static double[] Scale(double[] row, double[] mean, double[] std)
    {
        var o = new double[row.Length];
        for (int j = 0; j < row.Length; j++) o[j] = (row[j] - mean[j]) / std[j];
        return o;
    }

    public static double Sigmoid(double z) => 1.0 / (1.0 + Math.Exp(-Math.Max(-30, Math.Min(30, z))));

    /// <summary>Batch gradient descent logistic regression on standardised features. Returns weights with bias last.</summary>
    public static double[] TrainLogistic(double[][] x, int[] y, int iterations = 1500, double lr = 0.3, double l2 = 0.001, double posWeight = 1)
    {
        int n = x.Length, k = x[0].Length;
        var w = new double[k + 1];
        var grad = new double[k + 1];
        for (int it = 0; it < iterations; it++)
        {
            Array.Clear(grad);
            for (int i = 0; i < n; i++)
            {
                double z = w[k];
                for (int j = 0; j < k; j++) z += w[j] * x[i][j];
                double err = (Sigmoid(z) - y[i]) * (y[i] == 1 ? posWeight : 1);
                for (int j = 0; j < k; j++) grad[j] += err * x[i][j];
                grad[k] += err;
            }
            for (int j = 0; j <= k; j++) w[j] -= lr * (grad[j] / n + (j < k ? l2 * w[j] : 0));
        }
        return w;
    }

    public static double PredictLogistic(double[] w, double[] xs)
    {
        int k = xs.Length; double z = w[k];
        for (int j = 0; j < k; j++) z += w[j] * xs[j];
        return Sigmoid(z);
    }

    /// <summary>Ridge regression via the normal equations (Gaussian elimination). Weights with bias last; x already standardised.</summary>
    public static double[] TrainRidge(double[][] x, double[] y, double lambda = 1.0)
    {
        int n = x.Length, k = x[0].Length + 1;
        var a = new double[k, k + 1];
        for (int i = 0; i < n; i++)
        {
            var row = new double[k];
            Array.Copy(x[i], row, k - 1); row[k - 1] = 1;
            for (int p = 0; p < k; p++)
            {
                for (int q = 0; q < k; q++) a[p, q] += row[p] * row[q];
                a[p, k] += row[p] * y[i];
            }
        }
        for (int p = 0; p < k - 1; p++) a[p, p] += lambda; // do not penalise the bias
        for (int c = 0; c < k; c++)
        {
            int piv = c;
            for (int r = c + 1; r < k; r++) if (Math.Abs(a[r, c]) > Math.Abs(a[piv, c])) piv = r;
            if (piv != c) for (int q = 0; q <= k; q++) (a[c, q], a[piv, q]) = (a[piv, q], a[c, q]);
            double d = a[c, c]; if (Math.Abs(d) < 1e-12) continue;
            for (int q = c; q <= k; q++) a[c, q] /= d;
            for (int r = 0; r < k; r++)
            {
                if (r == c) continue;
                double f = a[r, c]; if (f == 0) continue;
                for (int q = c; q <= k; q++) a[r, q] -= f * a[c, q];
            }
        }
        var w = new double[k];
        for (int p = 0; p < k; p++) w[p] = a[p, k];
        return w;
    }

    public static double PredictLinear(double[] w, double[] xs)
    {
        double z = w[^1];
        for (int j = 0; j < xs.Length; j++) z += w[j] * xs[j];
        return z;
    }

    public static double Round(double v, int d = 2) => Math.Round(v, d, MidpointRounding.AwayFromZero);
}
