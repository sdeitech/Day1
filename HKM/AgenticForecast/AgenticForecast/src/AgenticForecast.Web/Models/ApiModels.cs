using System.Text.Json.Serialization;

namespace AgenticForecast.Web.Models;

// Shapes returned by AgenticForecast.Api. Names match the API's JSON exactly.

// ============================================================ agent

public sealed record AgentRunRequest(string Goal, int? MaxIterations = null);

public sealed class TraceStep
{
    public int Sequence { get; set; }
    public string Agent { get; set; } = "";
    public int Depth { get; set; }
    public string Kind { get; set; } = "";
    public string Summary { get; set; } = "";
    public string? Detail { get; set; }
    public long ElapsedMs { get; set; }
}

public sealed class AgentRunResponse
{
    public string Answer { get; set; } = "";
    public int OrchestratorIterations { get; set; }
    public int Delegations { get; set; }
    public bool HitLimit { get; set; }
    public long ElapsedMs { get; set; }
    public int PromptTokens { get; set; }
    public int CompletionTokens { get; set; }
    public List<TraceStep> Trace { get; set; } = [];
}

/// <summary>One NDJSON line from /api/agent/run/stream.</summary>
public sealed class StreamEvent
{
    public string Type { get; set; } = "";
    public TraceStep? Step { get; set; }
    public AgentRunResponse? Result { get; set; }
    public string? Message { get; set; }
}

public sealed class AgentInfo
{
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public List<ToolInfo> Tools { get; set; } = [];
}

public sealed class ToolInfo
{
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
}

// ============================================================ shared

public class ApiResult
{
    [JsonPropertyName("error")] public string? Error { get; set; }
}

public sealed class DateRange
{
    [JsonPropertyName("from")] public string From { get; set; } = "";
    [JsonPropertyName("to")] public string To { get; set; } = "";
}

public sealed class SplitInfo
{
    [JsonPropertyName("train")] public string Train { get; set; } = "";
    [JsonPropertyName("test")] public string Test { get; set; } = "";
    [JsonPropertyName("rule")] public string Rule { get; set; } = "";
}

public sealed class Gap
{
    [JsonPropertyName("gap")] public string Name { get; set; } = "";
    [JsonPropertyName("count")] public int Count { get; set; }
    [JsonPropertyName("handling")] public string Handling { get; set; } = "";
}

public sealed class FeatureWeight
{
    [JsonPropertyName("feature")] public string Feature { get; set; } = "";
    [JsonPropertyName("weight")] public double Weight { get; set; }
}

// ============================================================ HSS

public sealed class HssQuality : ApiResult
{
    [JsonPropertyName("file")] public string File { get; set; } = "";
    [JsonPropertyName("raw_rows")] public int RawRows { get; set; }
    [JsonPropertyName("patients")] public int Patients { get; set; }
    [JsonPropertyName("date_range")] public DateRange DateRange { get; set; } = new();
    [JsonPropertyName("gaps")] public List<Gap> Gaps { get; set; } = [];
    [JsonPropertyName("device_changes")] public List<DeviceChange> DeviceChanges { get; set; } = [];
    [JsonPropertyName("risk_rule")] public string RiskRule { get; set; } = "";
    [JsonPropertyName("risk_days")] public int RiskDays { get; set; }
    [JsonPropertyName("patient_days")] public int PatientDays { get; set; }
}

public sealed class DeviceChange
{
    [JsonPropertyName("patient_id")] public string PatientId { get; set; } = "";
    [JsonPropertyName("date")] public string Date { get; set; } = "";
    [JsonPropertyName("from")] public string From { get; set; } = "";
    [JsonPropertyName("to")] public string To { get; set; } = "";
}

public sealed class ClassificationCounts
{
    [JsonPropertyName("true_positive")] public int TruePositive { get; set; }
    [JsonPropertyName("false_positive")] public int FalsePositive { get; set; }
    [JsonPropertyName("false_negative")] public int FalseNegative { get; set; }
    [JsonPropertyName("true_negative")] public int TrueNegative { get; set; }
    [JsonPropertyName("recall")] public double Recall { get; set; }
    [JsonPropertyName("precision")] public double Precision { get; set; }
    [JsonPropertyName("accuracy")] public double Accuracy { get; set; }
}

public sealed class HssMethodResult
{
    [JsonPropertyName("method")] public string Method { get; set; } = "";
    [JsonPropertyName("metrics")] public ClassificationCounts Metrics { get; set; } = new();
}

public sealed class HssEvaluation : ApiResult
{
    [JsonPropertyName("split")] public SplitInfo Split { get; set; } = new();
    [JsonPropertyName("risk_days_in_test")] public int RiskDaysInTest { get; set; }
    [JsonPropertyName("baseline")] public HssMethodResult Baseline { get; set; } = new();
    [JsonPropertyName("model")] public HssMethodResult Model { get; set; } = new();
    [JsonPropertyName("always_no_risk_accuracy")] public double AlwaysNoRiskAccuracy { get; set; }
    [JsonPropertyName("weights")] public List<FeatureWeight> Weights { get; set; } = [];
    [JsonPropertyName("reading_guide")] public string ReadingGuide { get; set; } = "";
}

public sealed class VitalChange
{
    [JsonPropertyName("today")] public double? Today { get; set; }
    [JsonPropertyName("normal")] public double? Normal { get; set; }
    [JsonPropertyName("change")] public double? Change { get; set; }
}

public sealed class FlaggedPatient
{
    [JsonPropertyName("patient_id")] public string PatientId { get; set; } = "";
    [JsonPropertyName("probability")] public double Probability { get; set; }
    [JsonPropertyName("risk_today")] public int RiskToday { get; set; }
    [JsonPropertyName("spo2")] public VitalChange SpO2 { get; set; } = new();
    [JsonPropertyName("systolic")] public VitalChange Systolic { get; set; } = new();
    [JsonPropertyName("heart_rate")] public VitalChange HeartRate { get; set; } = new();
    [JsonPropertyName("reason")] public string Reason { get; set; } = "";
}

public sealed class WatchPatient
{
    [JsonPropertyName("patient_id")] public string PatientId { get; set; } = "";
    [JsonPropertyName("probability")] public double Probability { get; set; }
}

public sealed class HssFlags : ApiResult
{
    [JsonPropertyName("evening")] public string Evening { get; set; } = "";
    [JsonPropertyName("predicting_for")] public string PredictingFor { get; set; } = "";
    [JsonPropertyName("patients_scored")] public int PatientsScored { get; set; }
    [JsonPropertyName("flagged_count")] public int FlaggedCount { get; set; }
    [JsonPropertyName("flagged")] public List<FlaggedPatient> Flagged { get; set; } = [];
    [JsonPropertyName("watch_list")] public List<WatchPatient> WatchList { get; set; } = [];
    [JsonPropertyName("no_usable_data")] public List<string> NoUsableData { get; set; } = [];
    [JsonPropertyName("no_usable_data_note")] public string NoUsableDataNote { get; set; } = "";
    [JsonPropertyName("safety")] public string Safety { get; set; } = "";
}

public sealed class PatientFeatureLine
{
    [JsonPropertyName("feature")] public string Feature { get; set; } = "";
    [JsonPropertyName("today")] public double? Today { get; set; }
    [JsonPropertyName("avg_previous_7_days")] public double? AvgPrevious7Days { get; set; }
    [JsonPropertyName("change")] public double? Change { get; set; }
}

public sealed class PatientDay
{
    [JsonPropertyName("date")] public string Date { get; set; } = "";
    [JsonPropertyName("readings")] public int Readings { get; set; }
    [JsonPropertyName("heart_rate")] public double? HeartRate { get; set; }
    [JsonPropertyName("systolic")] public double? Systolic { get; set; }
    [JsonPropertyName("spo2")] public double? SpO2 { get; set; }
    [JsonPropertyName("min_spo2")] public double? MinSpO2 { get; set; }
    [JsonPropertyName("max_systolic")] public double? MaxSystolic { get; set; }
    [JsonPropertyName("risk_today")] public int RiskToday { get; set; }
}

public sealed class PatientFeatures : ApiResult
{
    [JsonPropertyName("patient_id")] public string PatientId { get; set; } = "";
    [JsonPropertyName("date")] public string Date { get; set; } = "";
    [JsonPropertyName("features")] public List<PatientFeatureLine> Features { get; set; } = [];
    [JsonPropertyName("risk_today")] public int? RiskToday { get; set; }
    [JsonPropertyName("risk_next_day_actual")] public int? RiskNextDayActual { get; set; }
    [JsonPropertyName("last_14_days")] public List<PatientDay> Last14Days { get; set; } = [];
}

// ============================================================ ESS

public sealed class EssQuality : ApiResult
{
    [JsonPropertyName("file")] public string File { get; set; } = "";
    [JsonPropertyName("raw_rows")] public int RawRows { get; set; }
    [JsonPropertyName("flowers")] public List<string> Flowers { get; set; } = [];
    [JsonPropertyName("date_range")] public DateRange DateRange { get; set; } = new();
    [JsonPropertyName("gaps")] public List<Gap> Gaps { get; set; } = [];
}

public sealed class ErrorScore
{
    [JsonPropertyName("method")] public string? Method { get; set; }
    [JsonPropertyName("mae")] public double Mae { get; set; }
    [JsonPropertyName("wape")] public double Wape { get; set; }
}

public sealed class EssOverall
{
    [JsonPropertyName("baseline")] public ErrorScore Baseline { get; set; } = new();
    [JsonPropertyName("model")] public ErrorScore Model { get; set; } = new();
    [JsonPropertyName("mae_reduction")] public double MaeReduction { get; set; }
}

public sealed class EssFlowerEvaluation
{
    [JsonPropertyName("flower")] public string Flower { get; set; } = "";
    [JsonPropertyName("error")] public string? Error { get; set; }
    [JsonPropertyName("train_days")] public int TrainDays { get; set; }
    [JsonPropertyName("test_days")] public int TestDays { get; set; }
    [JsonPropertyName("stockout_days_in_test")] public int StockoutDaysInTest { get; set; }
    [JsonPropertyName("baseline")] public ErrorScore? Baseline { get; set; }
    [JsonPropertyName("model")] public ErrorScore? Model { get; set; }
    [JsonPropertyName("mae_reduction")] public double MaeReduction { get; set; }
    [JsonPropertyName("weights")] public List<FeatureWeight> Weights { get; set; } = [];
}

public sealed class EssEvaluation : ApiResult
{
    [JsonPropertyName("split")] public SplitInfo Split { get; set; } = new();
    [JsonPropertyName("overall")] public EssOverall Overall { get; set; } = new();
    [JsonPropertyName("per_flower")] public List<EssFlowerEvaluation> PerFlower { get; set; } = [];
    [JsonPropertyName("reading_guide")] public string ReadingGuide { get; set; } = "";
}

public sealed class FlowerForecast
{
    [JsonPropertyName("flower")] public string Flower { get; set; } = "";
    [JsonPropertyName("error")] public string? Error { get; set; }
    [JsonPropertyName("expected_units")] public double ExpectedUnits { get; set; }
    [JsonPropertyName("baseline_same_day_last_week")] public double BaselineSameDayLastWeek { get; set; }
    [JsonPropertyName("sales_yesterday")] public double SalesYesterday { get; set; }
    [JsonPropertyName("event_tomorrow")] public bool EventTomorrow { get; set; }
    [JsonPropertyName("stockouts_last_14_days")] public int StockoutsLast14Days { get; set; }
    [JsonPropertyName("note")] public string? Note { get; set; }
}

public sealed class EssForecast : ApiResult
{
    [JsonPropertyName("evening")] public string Evening { get; set; } = "";
    [JsonPropertyName("forecast_for")] public string ForecastFor { get; set; } = "";
    [JsonPropertyName("forecasts")] public List<FlowerForecast> Forecasts { get; set; } = [];
    [JsonPropertyName("how_to_use")] public string HowToUse { get; set; } = "";
}

public sealed class SalesPoint
{
    [JsonPropertyName("date")] public string Date { get; set; } = "";
    [JsonPropertyName("units_sold")] public double UnitsSold { get; set; }
    [JsonPropertyName("stockout")] public bool Stockout { get; set; }
    [JsonPropertyName("is_event")] public bool IsEvent { get; set; }
}

public sealed class SalesHistory : ApiResult
{
    [JsonPropertyName("flower")] public string Flower { get; set; } = "";
    [JsonPropertyName("from")] public string From { get; set; } = "";
    [JsonPropertyName("to")] public string To { get; set; } = "";
    [JsonPropertyName("points")] public List<SalesPoint> Points { get; set; } = [];
}
