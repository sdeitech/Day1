namespace Platform.Application.Configuration;

public sealed class AIOptions
{
    public const string SectionName = "AI";

    /// <summary>mock or openai-compatible.</summary>
    public string Provider { get; set; } = "mock";
    public string ApiKey { get; set; } = string.Empty;
    public string Model { get; set; } = "gpt-4o-mini";
    public string BaseUrl { get; set; } = "https://api.openai.com/v1";
    public int TimeoutSeconds { get; set; } = 60;
    public int MaxRetries { get; set; } = 3;
    public double Temperature { get; set; } = 0.1;
    public int MaxOutputTokens { get; set; } = 2000;
    public int MaxInputCharacters { get; set; } = 20000;
    public string MockSpeechTranscript { get; set; } = string.Empty;
    public decimal? CostPer1KPromptTokensUsd { get; set; }
    public decimal? CostPer1KCompletionTokensUsd { get; set; }
}

public sealed class SpeechOptions
{
    public const string SectionName = "Speech";

    /// <summary>mock or openai-compatible (Whisper-compatible endpoint).</summary>
    public string Provider { get; set; } = "mock";
    public string ApiKey { get; set; } = string.Empty;
    public string Model { get; set; } = "whisper-1";
    public string BaseUrl { get; set; } = "https://api.openai.com/v1";
    public int TimeoutSeconds { get; set; } = 120;
    public long MaxFileBytes { get; set; } = 25 * 1024 * 1024;
    public int MaxDurationSeconds { get; set; } = 600;
    public string[] AllowedContentTypes { get; set; } =
    {
        "audio/wav", "audio/x-wav", "audio/mpeg", "audio/mp3", "audio/webm", "audio/ogg", "audio/mp4", "audio/m4a"
    };
}

public sealed class JwtOptions
{
    public const string SectionName = "Jwt";

    public string Issuer { get; set; } = "ai-platform";
    public string Audience { get; set; } = "ai-platform-ui";
    public string Secret { get; set; } = string.Empty;
    public int AccessTokenMinutes { get; set; } = 30;
    public int RefreshTokenDays { get; set; } = 7;
}

public sealed class CorsOptions
{
    public const string SectionName = "Cors";
    public string[] AllowedOrigins { get; set; } = { "http://localhost:4200" };
}

public sealed class RetentionOptions
{
    public const string SectionName = "Retention";

    public bool PersistAudio { get; set; }
    public int AudioRetentionHours { get; set; } = 24;
    public int RawInputRetentionDays { get; set; } = 365;
    public bool RedactRawInputAfterRetention { get; set; } = true;
}

public sealed class StorageOptions
{
    public const string SectionName = "Storage";
    public string UploadRoot { get; set; } = "uploads";
}

public sealed class SeedOptions
{
    public const string SectionName = "Seed";

    public bool Enabled { get; set; } = true;
    public string AdminEmail { get; set; } = "admin@example.local";
    public string AdminPassword { get; set; } = "ChangeMe_Admin_123!";
    public string DoctorEmail { get; set; } = "doctor@example.local";
    public string DoctorPassword { get; set; } = "ChangeMe_Doctor_123!";
    public string LogisticsEmail { get; set; } = "logistics@example.local";
    public string LogisticsPassword { get; set; } = "ChangeMe_Logistics_123!";
    public string ReadOnlyEmail { get; set; } = "viewer@example.local";
    public string ReadOnlyPassword { get; set; } = "ChangeMe_Viewer_123!";
}
