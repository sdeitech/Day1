namespace BookingAgent.Core.Services;

public sealed class ClinicOptions
{
    public const string Section = "Clinic";

    /// <summary>Appointment start times offered on every working day (clinic-local, HH:mm).</summary>
    public string[] SlotTimes { get; set; } = ["09:00", "10:30", "14:00", "16:30"];

    public DayOfWeek[] WorkingDays { get; set; } =
        [DayOfWeek.Monday, DayOfWeek.Tuesday, DayOfWeek.Wednesday, DayOfWeek.Thursday, DayOfWeek.Friday];

    public int BookingHorizonDays { get; set; } = 60;

    /// <summary>Guardrail: most future appointments one user may hold at once.</summary>
    public int MaxUpcomingAppointments { get; set; } = 5;

    /// <summary>Doctor schedule limits: longest single time-off range, and how many upcoming ranges one doctor may hold.</summary>
    public int MaxTimeOffDays { get; set; } = 90;
    public int MaxTimeOffEntries { get; set; } = 50;
}

public sealed class FlowerShopOptions
{
    public const string Section = "FlowerShop";

    public decimal DeliveryFee { get; set; } = 7.50m;
    public int MaxDeliveryDaysAhead { get; set; } = 30;

    /// <summary>Guardrail: orders above this total are refused.</summary>
    public decimal MaxOrderTotal { get; set; } = 500m;
}
