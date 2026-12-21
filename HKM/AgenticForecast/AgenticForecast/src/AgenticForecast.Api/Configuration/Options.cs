namespace AgenticForecast.Api.Configuration;

/// <summary>Bound from the "LLM" section. Any OpenAI-compatible provider works (Groq by default).</summary>
public sealed class LlmOptions
{
    public const string SectionName = "LLM";

    public string Provider { get; set; } = "groq";
    public string Endpoint { get; set; } = "https://api.groq.com/openai/v1";
    public string ApiKey { get; set; } = "";
    public string Model { get; set; } = "openai/gpt-oss-120b";
    public double Temperature { get; set; } = 0.2;
    public int MaxTokens { get; set; } = 4096;
    public int TimeoutSeconds { get; set; } = 120;
    public int MaxRetries { get; set; } = 3;
}

/// <summary>Limits for the delegation loop, bound from the "Agent" section.</summary>
public sealed class AgentOptions
{
    public const string SectionName = "Agent";

    /// <summary>How many LLM turns the orchestrator may take before it must answer.</summary>
    public int OrchestratorMaxIterations { get; set; } = 8;

    /// <summary>How many LLM turns each specialist may take per delegated task.</summary>
    public int SpecialistMaxIterations { get; set; } = 6;

    /// <summary>Hard cap on delegations in one run, to stop runaway loops.</summary>
    public int MaxDelegations { get; set; } = 8;

    /// <summary>Tool results longer than this are cut before going back to the LLM.</summary>
    public int MaxToolResultChars { get; set; } = 12000;
}

/// <summary>Where the CSVs live and the time-based train/test split from the use-case document.</summary>
public sealed class DataOptions
{
    public const string SectionName = "Data";

    public string HssReadingsPath { get; set; } = "Data/hss_patient_readings.csv";
    public string EssSalesPath { get; set; } = "Data/ess_flower_sales.csv";

    // HSS: train 1 Sep - 30 Oct 2026, test from 31 Oct 2026
    public DateOnly HssTestStart { get; set; } = new(2026, 10, 31);

    // ESS: train 1 Jan 2025 - 31 Aug 2026, test 1 Sep - 30 Nov 2026
    public DateOnly EssTestStart { get; set; } = new(2026, 9, 1);
    public DateOnly EssTestEnd { get; set; } = new(2026, 11, 30);

    // HSS training rule only. In real use, clinicians set these limits.
    public double SpO2RiskBelow { get; set; } = 92;
    public double SystolicRiskAtOrAbove { get; set; } = 160;
}
