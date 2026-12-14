using BookingAgent.Domain.Common;
using BookingAgent.Domain.Enums;

namespace BookingAgent.Domain.Entities;

public class AppUser : BaseEntity
{
    public string Email { get; set; } = default!;
    public string PasswordHash { get; set; } = default!;
    public string FullName { get; set; } = default!;
    public string? Phone { get; set; }
    public UserRole Role { get; set; } = UserRole.Customer;
    /// <summary>IANA time zone used to resolve relative dates ("tomorrow").</summary>
    public string TimeZoneId { get; set; } = "UTC";
    public string? DefaultAddress { get; set; }
    public string? DefaultPostalCode { get; set; }
    public bool IsActive { get; set; } = true;
}
