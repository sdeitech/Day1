using System.Collections.Concurrent;

namespace Backend.Forecast;

/// <summary>Holds the two synthetic files and caches pipeline results (the models are re-trained only when the limits change).</summary>
public class ForecastService
{
    public List<HssRaw> HssRawData { get; } = SyntheticData.GenerateHss();
    public List<EssRaw> EssRawData { get; } = SyntheticData.GenerateEss();

    readonly ConcurrentDictionary<(double, double), Lazy<HssContext>> _hss = new();
    readonly Lazy<EssResult> _ess;

    public ForecastService() => _ess = new Lazy<EssResult>(() => EssPipeline.Run(EssRawData));

    public HssContext Hss(double spo2Limit, double sbpLimit) =>
        _hss.GetOrAdd((spo2Limit, sbpLimit), k => new Lazy<HssContext>(() => HssPipeline.Run(HssRawData, k.Item1, k.Item2))).Value;

    public EssResult Ess() => _ess.Value;
}
