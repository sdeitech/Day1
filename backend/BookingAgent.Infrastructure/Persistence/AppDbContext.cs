using BookingAgent.Application.Abstractions;
using BookingAgent.Domain.Entities;
using BookingAgent.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace BookingAgent.Infrastructure.Persistence;

public class AppDbContext : DbContext, IAppDbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options) { }

    public DbSet<AppUser> Users => Set<AppUser>();
    public DbSet<Clinic> Clinics => Set<Clinic>();
    public DbSet<Doctor> Doctors => Set<Doctor>();
    public DbSet<DoctorSchedule> DoctorSchedules => Set<DoctorSchedule>();
    public DbSet<Appointment> Appointments => Set<Appointment>();
    public DbSet<Restaurant> Restaurants => Set<Restaurant>();
    public DbSet<RestaurantTable> RestaurantTables => Set<RestaurantTable>();
    public DbSet<TableReservation> TableReservations => Set<TableReservation>();
    public DbSet<TableSlotLock> TableSlotLocks => Set<TableSlotLock>();
    public DbSet<CatalogItem> CatalogItems => Set<CatalogItem>();
    public DbSet<CatalogItemOption> CatalogItemOptions => Set<CatalogItemOption>();
    public DbSet<Order> Orders => Set<Order>();
    public DbSet<OrderItem> OrderItems => Set<OrderItem>();
    public DbSet<PendingAction> PendingActions => Set<PendingAction>();
    public DbSet<ChatSession> ChatSessions => Set<ChatSession>();
    public DbSet<ChatMessage> ChatMessages => Set<ChatMessage>();
    public DbSet<IdempotencyRecord> IdempotencyRecords => Set<IdempotencyRecord>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
    public DbSet<SupportTicket> SupportTickets => Set<SupportTicket>();

    protected override void ConfigureConventions(ModelConfigurationBuilder b)
    {
        // Always materialize DateTime as UTC.
        b.Properties<DateTime>().HaveConversion<UtcConverter>();
        b.Properties<DateTime?>().HaveConversion<NullableUtcConverter>();
        b.Properties<decimal>().HavePrecision(18, 2);
    }

    protected override void OnModelCreating(ModelBuilder m)
    {
        m.Entity<AppUser>(e =>
        {
            e.HasIndex(x => x.Email).IsUnique();
            e.Property(x => x.Email).HasMaxLength(200);
            e.Property(x => x.FullName).HasMaxLength(100);
            e.Property(x => x.Phone).HasMaxLength(30);
            e.Property(x => x.TimeZoneId).HasMaxLength(64);
            e.Property(x => x.Role).HasConversion<int>();
        });

        m.Entity<Clinic>(e => { e.Property(x => x.Name).HasMaxLength(150); e.Property(x => x.TimeZoneId).HasMaxLength(64); });
        m.Entity<Doctor>(e =>
        {
            e.Property(x => x.Name).HasMaxLength(100);
            e.Property(x => x.Specialty).HasMaxLength(40);
            e.HasIndex(x => x.Specialty);
            e.HasOne(x => x.Clinic).WithMany(c => c.Doctors).HasForeignKey(x => x.ClinicId).OnDelete(DeleteBehavior.Restrict);
        });
        m.Entity<DoctorSchedule>(e => e.HasOne(x => x.Doctor).WithMany(d => d.Schedules).HasForeignKey(x => x.DoctorId).OnDelete(DeleteBehavior.Cascade));

        m.Entity<Appointment>(e =>
        {
            e.HasIndex(x => x.Reference).IsUnique();
            e.HasIndex(x => new { x.UserId, x.StartUtc });
            // Database-level guarantee: a doctor cannot have two ACTIVE appointments at the same start.
            e.HasIndex(x => new { x.DoctorId, x.StartUtc }).IsUnique().HasFilter("[Status] = 0");
            e.Property(x => x.Reference).HasMaxLength(20);
            e.Property(x => x.PatientName).HasMaxLength(100);
            e.Property(x => x.ContactPhone).HasMaxLength(30);
            e.Property(x => x.AppointmentType).HasMaxLength(40);
            e.Property(x => x.Status).HasConversion<int>();
            e.HasOne(x => x.Doctor).WithMany().HasForeignKey(x => x.DoctorId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Clinic).WithMany().HasForeignKey(x => x.ClinicId).OnDelete(DeleteBehavior.Restrict);
        });

        m.Entity<Restaurant>(e => { e.Property(x => x.Name).HasMaxLength(150); e.Property(x => x.DeliveryPostalPrefixes).HasMaxLength(200); e.Property(x => x.TimeZoneId).HasMaxLength(64); });
        m.Entity<RestaurantTable>(e => e.HasOne(x => x.Restaurant).WithMany(r => r.Tables).HasForeignKey(x => x.RestaurantId).OnDelete(DeleteBehavior.Cascade));
        m.Entity<TableReservation>(e =>
        {
            e.HasIndex(x => x.Reference).IsUnique();
            e.HasIndex(x => new { x.UserId, x.StartUtc });
            e.Property(x => x.Reference).HasMaxLength(20);
            e.Property(x => x.SpecialRequests).HasMaxLength(300);
            e.Property(x => x.Status).HasConversion<int>();
            e.HasOne(x => x.Restaurant).WithMany().HasForeignKey(x => x.RestaurantId).OnDelete(DeleteBehavior.Restrict);
            e.HasOne(x => x.Table).WithMany().HasForeignKey(x => x.TableId).OnDelete(DeleteBehavior.Restrict);
        });
        m.Entity<TableSlotLock>(e => e.HasIndex(x => new { x.TableId, x.SlotStartUtc }).IsUnique());

        m.Entity<CatalogItem>(e =>
        {
            e.Property(x => x.Name).HasMaxLength(150);
            e.Property(x => x.Category).HasMaxLength(60);
            e.Property(x => x.Kind).HasConversion<int>();
            e.HasIndex(x => new { x.Kind, x.RestaurantId });
            e.HasOne(x => x.Restaurant).WithMany(r => r.MenuItems).HasForeignKey(x => x.RestaurantId).OnDelete(DeleteBehavior.Restrict);
        });
        m.Entity<CatalogItemOption>(e =>
        {
            e.Property(x => x.Kind).HasConversion<int>();
            e.HasOne(x => x.CatalogItem).WithMany(i => i.Options).HasForeignKey(x => x.CatalogItemId).OnDelete(DeleteBehavior.Cascade);
        });

        m.Entity<Order>(e =>
        {
            e.HasIndex(x => x.Reference).IsUnique();
            e.HasIndex(x => new { x.UserId, x.CreatedAtUtc });
            e.Property(x => x.Reference).HasMaxLength(20);
            e.Property(x => x.Currency).HasMaxLength(3);
            e.Property(x => x.DeliveryAddress).HasMaxLength(300);
            e.Property(x => x.DeliveryPostalCode).HasMaxLength(12);
            e.Property(x => x.SpecialInstructions).HasMaxLength(300);
            e.Property(x => x.PaymentReference).HasMaxLength(100);
            e.Property(x => x.Kind).HasConversion<int>();
            e.Property(x => x.Status).HasConversion<int>();
            e.Property(x => x.Fulfillment).HasConversion<int>();
            e.Property(x => x.PaymentMethod).HasConversion<int>();
            e.Property(x => x.PaymentStatus).HasConversion<int>();
            e.HasOne(x => x.Restaurant).WithMany().HasForeignKey(x => x.RestaurantId).OnDelete(DeleteBehavior.Restrict);
        });
        m.Entity<OrderItem>(e => e.HasOne(x => x.Order).WithMany(o => o.Items).HasForeignKey(x => x.OrderId).OnDelete(DeleteBehavior.Cascade));

        m.Entity<PendingAction>(e =>
        {
            e.HasIndex(x => new { x.UserId, x.SessionId, x.Status });
            e.Property(x => x.SessionId).HasMaxLength(64);
            e.Property(x => x.PayloadHash).HasMaxLength(64);
            e.Property(x => x.Summary).HasMaxLength(1000);
            e.Property(x => x.ResultReference).HasMaxLength(40);
            e.Property(x => x.FailureReason).HasMaxLength(500);
            e.Property(x => x.Kind).HasConversion<int>();
            e.Property(x => x.Status).HasConversion<int>();
        });

        m.Entity<ChatSession>(e => { e.HasIndex(x => new { x.UserId, x.LastActiveUtc }); e.Property(x => x.Title).HasMaxLength(100); });
        m.Entity<ChatMessage>(e =>
        {
            e.Property(x => x.Role).HasConversion<int>();
            e.HasIndex(x => new { x.ChatSessionId, x.CreatedAtUtc });
            e.HasOne(x => x.ChatSession).WithMany(s => s.Messages).HasForeignKey(x => x.ChatSessionId).OnDelete(DeleteBehavior.Cascade);
        });

        m.Entity<IdempotencyRecord>(e =>
        {
            e.HasIndex(x => new { x.UserId, x.Scope, x.Key }).IsUnique();
            e.Property(x => x.Scope).HasMaxLength(40);
            e.Property(x => x.Key).HasMaxLength(100);
            e.Property(x => x.RequestHash).HasMaxLength(64);
        });
        m.Entity<AuditLog>(e => { e.HasIndex(x => new { x.UserId, x.CreatedAtUtc }); e.Property(x => x.Action).HasMaxLength(60); e.Property(x => x.EntityType).HasMaxLength(60); e.Property(x => x.Detail).HasMaxLength(500); });
        m.Entity<SupportTicket>(e => { e.HasIndex(x => x.Reference).IsUnique(); e.Property(x => x.Reason).HasMaxLength(500); e.Property(x => x.Status).HasConversion<int>(); });
    }
}

public sealed class UtcConverter : ValueConverter<DateTime, DateTime>
{
    public UtcConverter() : base(v => v.Kind == DateTimeKind.Utc ? v : v.ToUniversalTime(), v => DateTime.SpecifyKind(v, DateTimeKind.Utc)) { }
}

public sealed class NullableUtcConverter : ValueConverter<DateTime?, DateTime?>
{
    public NullableUtcConverter() : base(
        v => v.HasValue ? (v.Value.Kind == DateTimeKind.Utc ? v.Value : v.Value.ToUniversalTime()) : v,
        v => v.HasValue ? DateTime.SpecifyKind(v.Value, DateTimeKind.Utc) : v) { }
}
