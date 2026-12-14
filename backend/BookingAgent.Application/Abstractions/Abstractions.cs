using BookingAgent.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;

namespace BookingAgent.Application.Abstractions;

public interface IAppDbContext
{
    DbSet<AppUser> Users { get; }
    DbSet<Clinic> Clinics { get; }
    DbSet<Doctor> Doctors { get; }
    DbSet<DoctorSchedule> DoctorSchedules { get; }
    DbSet<Appointment> Appointments { get; }
    DbSet<Restaurant> Restaurants { get; }
    DbSet<RestaurantTable> RestaurantTables { get; }
    DbSet<TableReservation> TableReservations { get; }
    DbSet<TableSlotLock> TableSlotLocks { get; }
    DbSet<CatalogItem> CatalogItems { get; }
    DbSet<CatalogItemOption> CatalogItemOptions { get; }
    DbSet<Order> Orders { get; }
    DbSet<OrderItem> OrderItems { get; }
    DbSet<PendingAction> PendingActions { get; }
    DbSet<ChatSession> ChatSessions { get; }
    DbSet<ChatMessage> ChatMessages { get; }
    DbSet<IdempotencyRecord> IdempotencyRecords { get; }
    DbSet<AuditLog> AuditLogs { get; }
    DbSet<SupportTicket> SupportTickets { get; }
    DatabaseFacade Database { get; }
    Task<int> SaveChangesAsync(CancellationToken ct = default);
}

public sealed record PaymentResult(bool Success, string? Reference, string? FailureReason);

public interface IPaymentGateway
{
    Task<PaymentResult> AuthorizeAsync(Guid userId, decimal amount, string currency, string idempotencyKey, CancellationToken ct);
    /// <summary>amount = 0 refunds the full authorized amount (used for compensation).</summary>
    Task<PaymentResult> RefundAsync(string paymentReference, decimal amount, CancellationToken ct);
}

public interface INotificationService
{
    Task NotifyAsync(Guid userId, string title, string message, CancellationToken ct = default);
}

public interface ITokenService
{
    (string Token, DateTime ExpiresAtUtc) Create(AppUser user);
}

public interface IAuditService
{
    Task WriteAsync(Guid? userId, string action, string entityType, string? entityId, string source, string? detail = null, CancellationToken ct = default);
}

public sealed record AgentChatRequest(
    string SessionId, string? Message, AgentConfirmation? Confirmation, string? SelectionId, string AccessToken, string TimeZoneId,
    AgentProfile Profile, bool IdleExpired, IReadOnlyList<AgentHistoryItem>? History);

public sealed record AgentConfirmation(Guid ActionId, bool Approved);
public sealed record AgentProfile(string FullName, string? Phone, string? DefaultAddress, string? DefaultPostalCode);
public sealed record AgentHistoryItem(string Role, string Content);

public sealed record AgentChatResponse(string Reply, System.Text.Json.JsonElement? Ui, bool Degraded = false);

public interface IAgentClient
{
    Task<AgentChatResponse> ChatAsync(AgentChatRequest request, CancellationToken ct);

    /// <summary>Voice/text → structured form extraction. Returns the agent's JSON body, or null if the agent is unavailable.</summary>
    Task<System.Text.Json.JsonElement?> ExtractAsync(System.Text.Json.JsonElement request, CancellationToken ct);
}
