namespace BookingAgent.Application.Abstractions;

public sealed class BusinessOptions
{
    public const string Section = "Business";
    public string Currency { get; set; } = "USD";
    public int MinLeadMinutes { get; set; } = 30;
    public int MaxAdvanceDays { get; set; } = 90;
    public int CancelCutoffMinutes { get; set; } = 120;
    public int PendingActionMinutes { get; set; } = 15;
    public decimal ProductTaxRate { get; set; } = 0.08m;
    public decimal ProductShippingFee { get; set; } = 5m;
    public decimal ProductFreeShippingThreshold { get; set; } = 100m;
    public string EmergencyGuidance { get; set; } =
        "If you or someone else may be in danger or having a medical emergency, call your local emergency number immediately. This assistant cannot help with emergencies.";
}
