namespace AgenticForecast.Api.Domain.Common;

/// <summary>HSS predicts yes/no, so we count right and wrong flags.</summary>
public sealed record ClassificationMetrics(int TruePositive, int FalsePositive, int FalseNegative, int TrueNegative)
{
    public int Total => TruePositive + FalsePositive + FalseNegative + TrueNegative;

    /// <summary>Of all real risk days, how many did we catch?</summary>
    public double Recall => Ratio(TruePositive, TruePositive + FalseNegative);

    /// <summary>Of all flags, how many were right?</summary>
    public double Precision => Ratio(TruePositive, TruePositive + FalsePositive);

    /// <summary>Of all predictions, how many were right? Misleading when risk days are rare.</summary>
    public double Accuracy => Ratio(TruePositive + TrueNegative, Total);

    /// <summary>What an "always no risk" system would score. Shows why accuracy misleads.</summary>
    public double AlwaysNoRiskAccuracy => Ratio(FalsePositive + TrueNegative, Total);

    public static ClassificationMetrics From(IEnumerable<(int actual, int predicted)> pairs)
    {
        int tp = 0, fp = 0, fn = 0, tn = 0;
        foreach (var (a, p) in pairs)
        {
            if (a == 1 && p == 1) tp++;
            else if (a == 0 && p == 1) fp++;
            else if (a == 1 && p == 0) fn++;
            else tn++;
        }
        return new ClassificationMetrics(tp, fp, fn, tn);
    }

    private static double Ratio(int a, int b) => b == 0 ? 0 : Math.Round((double)a / b, 4);
}

/// <summary>ESS predicts a number, so we measure how far off it was.</summary>
public sealed record RegressionMetrics(int Days, double Mae, double Wape, double TotalActual, double TotalAbsoluteError)
{
    public static RegressionMetrics From(IEnumerable<(double actual, double forecast)> pairs)
    {
        var list = pairs.ToList();
        if (list.Count == 0) return new RegressionMetrics(0, 0, 0, 0, 0);
        var absErr = list.Sum(p => Math.Abs(p.actual - p.forecast));
        var actual = list.Sum(p => p.actual);
        return new RegressionMetrics(
            list.Count,
            Math.Round(absErr / list.Count, 2),
            actual == 0 ? 0 : Math.Round(absErr / actual, 4),
            Math.Round(actual, 1),
            Math.Round(absErr, 1));
    }
}
