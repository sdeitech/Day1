namespace Backend.Forecast;

// ------------------------------------------------------------------ raw (messy) data, as the CSV files hold it
public record HssRaw(string PatientId, DateTime Time, string DeviceId, double? HeartRate, double? SystolicBp, double? Spo2, int Age, double? Glucose, int? Steps);

public record EssRaw(DateOnly Date, string Flower, int UnitsSold, int? OpeningStock, int StockoutFlag, double? Price, int? UnitsWasted, string? Promotion, string? Event);

// ------------------------------------------------------------------ shared result pieces
public record GapRow(string Gap, int Found, string Action);
public record SplitInfo(string TrainFrom, string TrainTo, string TestFrom, string TestTo, int TrainRows, int TestRows, string Note);
public record ModelInfo(string Key, string Name, string Description, double DefaultThreshold);

// ------------------------------------------------------------------ HSS
public record HssOverview(int Patients, int RawReadings, int CleanReadings, int PatientDays, string From, string To, double RiskDayRatePct);
public record FeatureRow(string Feature, double Today, double Avg7, double Change);
public record HssExample(string Patient, string Date, List<FeatureRow> Rows, int RiskToday, int BaselinePrediction, int Actual, double ModelProbability, string Note);
public record HssTestRow(string P, string D, int Y, int B, double[] Pr);
public record WeightRow(string Feature, double Weight);
public record ReviewRow(string Patient, string Date, double Probability, string[] Reasons, double HrToday, double SbpToday, double Spo2Today);

public class HssResult
{
    public required double Spo2Limit { get; init; }
    public required double SbpLimit { get; init; }
    public required HssOverview Overview { get; init; }
    public required List<GapRow> Gaps { get; init; }
    public required SplitInfo Split { get; init; }
    public required int TestRiskDays { get; init; }
    public required double AlwaysNoRiskAccuracy { get; init; }
    public required List<string> Features { get; init; }
    public required HssExample Example { get; init; }
    public required List<ModelInfo> Models { get; init; }
    public required List<HssTestRow> Test { get; init; }
    public required List<WeightRow> Weights { get; init; }
    public required List<ReviewRow> Review { get; init; }
    public required string ReviewDate { get; init; }
}

public record DailyPoint(string Date, double? Hr, double? Sbp, double? Spo2, bool Risk, string Device);
public record PatientSeries(string Patient, double Spo2Limit, double SbpLimit, List<DailyPoint> Days, List<string> Patients);

// ------------------------------------------------------------------ ESS
public record EssOverview(int Flowers, int Rows, string From, string To, int Days);
public record EssFeatureRow(string Feature, string Value, string Meaning);
public record EssExample(string Flower, string TargetDate, List<EssFeatureRow> Rows, double Baseline, double Actual, Dictionary<string, double> Forecasts);
public record EssModelScore(string Key, string Name, double Mae, double Wape, Dictionary<string, double> MaeByFlower);
public record EssTestRow(string D, string F, double A, double B, double Lr, double Rf, double Gb, int S);
public record EssTomorrow(string Flower, string Date, double Baseline, double Lr, double Rf, double Gb);
public record EssPoint(string F, string D, int U, int S, string? E);
public record EssEvent(string Date, string Name);

public class EssResult
{
    public required EssOverview Overview { get; init; }
    public required List<GapRow> Gaps { get; init; }
    public required SplitInfo Split { get; init; }
    public required List<string> Features { get; init; }
    public required EssExample Example { get; init; }
    public required List<EssModelScore> Models { get; init; }
    public required double BestImprovementPct { get; init; }
    public required string BestModel { get; init; }
    public required List<EssTestRow> Test { get; init; }
    public required List<EssTomorrow> Tomorrow { get; init; }
    public required List<EssPoint> Series { get; init; }
    public required List<EssEvent> Events { get; init; }
    public required string StockoutExample { get; init; }
}
