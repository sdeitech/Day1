using BookingAgent.Domain.Common;
using BookingAgent.Domain.Enums;

namespace BookingAgent.Domain.Entities;

public class Restaurant : BaseEntity
{
    public string Name { get; set; } = default!;
    public string Cuisine { get; set; } = default!;
    public string Address { get; set; } = default!;
    public string TimeZoneId { get; set; } = "UTC";
    public TimeOnly OpensAt { get; set; } = new(11, 0);
    public TimeOnly ClosesAt { get; set; } = new(23, 0);
    public int ReservationMinutes { get; set; } = 90;
    public bool AcceptsDelivery { get; set; } = true;
    public bool AcceptsPickup { get; set; } = true;
    /// <summary>Comma separated postal code prefixes covered by delivery.</summary>
    public string DeliveryPostalPrefixes { get; set; } = string.Empty;
    public decimal DeliveryFee { get; set; }
    public decimal MinimumOrder { get; set; }
    public decimal TaxRate { get; set; } = 0.05m;
    public decimal DiscountPercent { get; set; }
    public decimal DiscountThreshold { get; set; }
    public int PrepMinutes { get; set; } = 25;
    public bool IsActive { get; set; } = true;
    public List<RestaurantTable> Tables { get; set; } = new();
    public List<CatalogItem> MenuItems { get; set; } = new();
}

public class RestaurantTable : BaseEntity
{
    public Guid RestaurantId { get; set; }
    public Restaurant? Restaurant { get; set; }
    public string Label { get; set; } = default!;
    public int Capacity { get; set; }
    public bool IsActive { get; set; } = true;
}

public class TableReservation : BaseEntity
{
    public string Reference { get; set; } = default!;
    public Guid UserId { get; set; }
    public Guid RestaurantId { get; set; }
    public Restaurant? Restaurant { get; set; }
    public Guid TableId { get; set; }
    public RestaurantTable? Table { get; set; }
    public DateTime StartUtc { get; set; }
    public DateTime EndUtc { get; set; }
    public int PartySize { get; set; }
    public ReservationStatus Status { get; set; } = ReservationStatus.Confirmed;
    public string? SpecialRequests { get; set; }
}
