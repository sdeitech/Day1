using BookingAgent.Domain.Enums;

namespace BookingAgent.Application.Common;

/// <summary>Identity of the authenticated caller. Never taken from LLM output.</summary>
public sealed record UserContext(Guid UserId, UserRole Role, string TimeZoneId = "UTC")
{
    public bool IsStaff => Role is UserRole.Staff or UserRole.Admin;
    public bool CanAccess(Guid ownerId) => IsStaff || ownerId == UserId;
}
