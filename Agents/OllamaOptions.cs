namespace ClinicFlowerAgent.Agents;

public sealed class OllamaOptions
{
    public string BaseUrl { get; set; } = "http://localhost:11434";
    public string Model { get; set; } = "qwen2.5:7b";
    public double Temperature { get; set; } = 0.2;
    public int MaxToolRounds { get; set; } = 5;
}
