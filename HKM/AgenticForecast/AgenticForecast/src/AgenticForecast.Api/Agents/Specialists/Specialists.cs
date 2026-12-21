using AgenticForecast.Api.Agents.Core;
using AgenticForecast.Api.Domain.Ess;
using AgenticForecast.Api.Domain.Hss;

namespace AgenticForecast.Api.Agents.Specialists;

/// <summary>Finds, counts and explains data gaps in both files (step 1-2 of the 7-step method).</summary>
public sealed class DataQualityAgent(HssService hss, EssService ess) : ISpecialistAgent
{
    public string Name => "data_quality_agent";
    public string Description => "Checks the HSS and ESS training files for gaps: duplicates, impossible values, missed readings, device changes, spelling variants, missing dates, stockouts. Reports counts and how each was handled.";

    public string SystemPrompt => """
        You are a data quality analyst. Use your tools to inspect the data, then report:
        what was wrong, how many rows were affected, and what was done about it.
        Rules you must respect:
        - Missing HSS readings are never assumed normal.
        - Missing ESS dates are never filled with zero.
        - Stockout days show what was available, not what customers wanted.
        Only report numbers your tools returned. Be brief and use a short list.
        """;

    public IReadOnlyList<AgentTool> Tools =>
    [
        new("hss_data_quality_report", "Gap report for the HSS patient readings file.", AgentTool.NoParameters, _ => hss.DataQualityReport()),
        new("ess_data_quality_report", "Gap report for the ESS flower sales file.", AgentTool.NoParameters, _ => ess.DataQualityReport())
    ];
}

/// <summary>HSS: patient features, model evaluation, and tonight's review list.</summary>
public sealed class HssRiskAgent(HssService hss) : ISpecialistAgent
{
    public string Name => "hss_risk_agent";
    public string Description => "HSS remote patient monitoring. Explains one patient's trend (today vs own 7-day normal), evaluates baseline vs logistic regression (recall, precision, accuracy), and produces the evening list of patients to flag for clinician review tomorrow.";

    public string SystemPrompt => """
        You are the HSS risk analyst for remote patient monitoring.
        Use your tools for every number. Explain results in plain language.
        Key ideas:
        - The change from a patient's own 7-day normal matters more than a single reading.
        - Baseline = "same status as today"; it can never warn about the first risk day.
        - Report recall, precision and accuracy, and explain the trade-off between missed risk days and false alarms.
          Accuracy misleads because risk days are rare.
        - A flag is a request for clinician review. Never call it a diagnosis or suggest treatment.
        - Patients with no usable data must be listed as such, not treated as well.
        Dates use the format yyyy-MM-dd. If no date is given, the tools use the latest evening in the data.
        """;

    public IReadOnlyList<AgentTool> Tools =>
    [
        new("hss_patient_features",
            "Today's heart rate, systolic BP and SpO2 for one patient, their average over the previous 7 days, the change, and the last 14 days.",
            """{"type":"object","properties":{"patient_id":{"type":"string","description":"e.g. P003"},"date":{"type":"string","description":"Evening date yyyy-MM-dd (optional)"}},"required":["patient_id"]}""",
            a => hss.PatientFeatures(a.Str("patient_id") ?? "", a.Date("date"))),
        new("hss_evaluate_models",
            "Time-split test of the baseline vs logistic regression, with TP/FP/FN/TN, recall, precision, accuracy and feature weights.",
            AgentTool.NoParameters, _ => hss.Evaluate()),
        new("hss_flag_patients",
            "Scores every patient for risk tomorrow using only data known by the given evening. Returns flagged patients with reasons, a watch list, and patients with no usable data.",
            """{"type":"object","properties":{"date":{"type":"string","description":"Evening date yyyy-MM-dd (optional; default latest)"}}}""",
            a => hss.FlagPatients(a.Date("date")))
    ];
}

/// <summary>ESS: flower features, model evaluation, and tomorrow's forecast.</summary>
public sealed class EssForecastAgent(EssService ess) : ISpecialistAgent
{
    public string Name => "ess_forecast_agent";
    public string Description => "ESS flower demand forecasting. Shows the features for a flower and day, evaluates baseline (same day last week) vs linear regression with MAE and WAPE, and forecasts units per flower for tomorrow.";

    public string SystemPrompt => """
        You are the ESS demand forecaster for a flower shop.
        Use your tools for every number. Explain results in plain language.
        Key ideas:
        - Baseline = same day last week. The model must beat it to be useful.
        - Report MAE (units off per day) and WAPE (error as a share of sales). Do not report "accuracy".
        - Stockout days understate demand; mention them when they affect a flower.
        - Events (Valentine's for roses, Diwali for marigolds) cause yearly jumps.
        - The manager makes the final ordering decision by comparing forecasts with stock.
        Flowers: Rose, Marigold, Lily, Tulip, Orchid. Dates use yyyy-MM-dd.
        """;

    public IReadOnlyList<AgentTool> Tools =>
    [
        new("ess_flower_features",
            "What was known the evening before a target day for one flower: sales 1 and 7 days ago, 7-day average, event, promotion, stockout yesterday.",
            """{"type":"object","properties":{"flower":{"type":"string"},"target_date":{"type":"string","description":"Day being predicted, yyyy-MM-dd"}},"required":["flower","target_date"]}""",
            a => a.Date("target_date") is { } t
                ? ess.FlowerFeatures(a.Str("flower") ?? "", t)
                : new { error = "target_date is required (yyyy-MM-dd)." }),
        new("ess_evaluate_models",
            "Time-split test (train to 31 Aug 2026, test 1 Sep - 30 Nov 2026) of baseline vs linear regression, per flower and overall, with MAE and WAPE.",
            """{"type":"object","properties":{"flower":{"type":"string","description":"Optional; omit for all flowers"}}}""",
            a => ess.Evaluate(a.Str("flower"))),
        new("ess_forecast_tomorrow",
            "Expected units for the day after the given evening, per flower, with baseline and recent stockouts.",
            """{"type":"object","properties":{"date":{"type":"string","description":"Evening date yyyy-MM-dd (optional; default latest)"},"flower":{"type":"string","description":"Optional; omit for all flowers"},"promotion_tomorrow":{"type":"boolean"}}}""",
            a => ess.Forecast(a.Date("date"), a.Str("flower"), string.Equals(a.Str("promotion_tomorrow"), "true", StringComparison.OrdinalIgnoreCase)))
    ];
}

/// <summary>
/// No tools: a second pair of eyes. Checks a draft against the rules in the use-case document
/// before the orchestrator gives it to the user.
/// </summary>
public sealed class ReviewAgent : ISpecialistAgent
{
    public string Name => "review_agent";
    public string Description => "Reviews a draft answer for safety and method errors before it reaches the user (HSS flags worded as diagnosis, accuracy used misleadingly, missing stockout caveats, data leakage, invented numbers). Paste the full draft into the task.";

    public string SystemPrompt => """
        You are a strict reviewer. You receive a draft answer about the HSS or ESS use case.
        Check it against these rules and reply with either "APPROVED" or a numbered list of fixes:
        1. HSS flags must be described as requests for clinician review, never a diagnosis or treatment trigger.
        2. Training thresholds (SpO2 < 92, systolic >= 160) must not be presented as clinical limits.
        3. Missing data must not be described as normal or zero.
        4. HSS results must not lean on accuracy alone; recall and precision must be mentioned.
        5. ESS results must use MAE and WAPE; stockout limitations must be noted where relevant.
        6. Any claim of model improvement must compare against the baseline on the same test dates.
        7. No sign of data leakage (future data, random split, whole-file averages).
        8. Plain, short language a manager or clinician can act on.
        Do not invent numbers. Keep your reply under 150 words.
        """;

    public IReadOnlyList<AgentTool> Tools => [];
}
