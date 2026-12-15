namespace Platform.Application.Configuration;

public sealed class PlatformInfoOptions
{
    public const string SectionName = "Platform";

    public string EnvironmentName { get; set; } = "Development";
    public string ProductName { get; set; } = "Clinical & Logistics AI Platform";
    public string Version { get; set; } = "1.0.0";
}
