using BookingAgent.Core.Domain;
using BookingAgent.Core.Repositories;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace BookingAgent.Infrastructure.Persistence;

public sealed class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options), IUnitOfWork
{
    public DbSet<Doctor> Doctors => Set<Doctor>();
    public DbSet<Appointment> Appointments => Set<Appointment>();
    public DbSet<Bouquet> Bouquets => Set<Bouquet>();
    public DbSet<FlowerOrder> FlowerOrders => Set<FlowerOrder>();
    public DbSet<Conversation> Conversations => Set<Conversation>();
    public DbSet<ConversationMessage> ConversationMessages => Set<ConversationMessage>();
    public DbSet<PendingAction> PendingActions => Set<PendingAction>();
    public DbSet<DoctorAccount> DoctorAccounts => Set<DoctorAccount>();
    public DbSet<DoctorSchedule> DoctorSchedules => Set<DoctorSchedule>();
    public DbSet<WorkingBlock> WorkingBlocks => Set<WorkingBlock>();
    public DbSet<DoctorTimeOff> DoctorTimeOff => Set<DoctorTimeOff>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        // Money is stored as integer cents: exact, and comparable in SQL on every provider.
        var cents = new Microsoft.EntityFrameworkCore.Storage.ValueConversion.ValueConverter<decimal, long>(
            v => (long)Math.Round(v * 100m), v => v / 100m);

        b.Entity<Doctor>(e =>
        {
            e.Property(x => x.Name).HasMaxLength(120).IsRequired();
            e.Property(x => x.Specialty).HasMaxLength(80).IsRequired();
            e.Property(x => x.Clinic).HasMaxLength(120).IsRequired();
            e.Property(x => x.Fee).HasConversion(cents);
            e.HasIndex(x => x.Specialty);
        });

        b.Entity<Appointment>(e =>
        {
            e.Property(x => x.BookingReference).HasMaxLength(20).IsRequired();
            e.Property(x => x.UserId).HasMaxLength(100).IsRequired();
            e.Property(x => x.Reason).HasMaxLength(200).IsRequired();
            e.HasOne(x => x.Doctor).WithMany().HasForeignKey(x => x.DoctorId).OnDelete(DeleteBehavior.Restrict);
            // The guard against double booking: one appointment per doctor and start time.
            e.HasIndex(x => new { x.DoctorId, x.StartTime }).IsUnique();
            e.HasIndex(x => x.UserId);
        });

        b.Entity<Bouquet>(e =>
        {
            e.Property(x => x.Name).HasMaxLength(120).IsRequired();
            e.Property(x => x.Description).HasMaxLength(400).IsRequired();
            e.Property(x => x.Price).HasConversion(cents);
        });

        b.Entity<FlowerOrder>(e =>
        {
            e.Property(x => x.OrderReference).HasMaxLength(20).IsRequired();
            e.Property(x => x.OrderKey).HasMaxLength(64).IsRequired();
            e.Property(x => x.UserId).HasMaxLength(100).IsRequired();
            e.Property(x => x.RecipientName).HasMaxLength(100).IsRequired();
            e.Property(x => x.DeliveryAddress).HasMaxLength(300).IsRequired();
            e.Property(x => x.CardMessage).HasMaxLength(300);
            e.Property(x => x.ItemPrice).HasConversion(cents);
            e.Property(x => x.DeliveryFee).HasConversion(cents);
            e.Property(x => x.Total).HasConversion(cents);
            e.HasOne(x => x.Bouquet).WithMany().HasForeignKey(x => x.BouquetId).OnDelete(DeleteBehavior.Restrict);
            // The guard against buying the same order twice (retries, double clicks, concurrent requests).
            e.HasIndex(x => x.OrderKey).IsUnique();
            e.HasIndex(x => x.UserId);
        });

        b.Entity<Conversation>(e =>
        {
            e.Property(x => x.UserId).HasMaxLength(100).IsRequired();
            e.HasIndex(x => x.UserId);
        });

        b.Entity<ConversationMessage>(e =>
        {
            e.Property(x => x.Role).HasMaxLength(20).IsRequired();
            e.Property(x => x.ContentJson).IsRequired();
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(x => new { x.ConversationId, x.Sequence }).IsUnique();
        });

        b.Entity<DoctorAccount>(e =>
        {
            e.Property(x => x.UserId).HasMaxLength(100).IsRequired();
            e.HasOne(x => x.Doctor).WithMany().HasForeignKey(x => x.DoctorId).OnDelete(DeleteBehavior.Cascade);
            // One account per doctor and one doctor per account: ownership can never be ambiguous.
            e.HasIndex(x => x.UserId).IsUnique();
            e.HasIndex(x => x.DoctorId).IsUnique();
        });

        b.Entity<DoctorSchedule>(e =>
        {
            e.HasKey(x => x.DoctorId);
            e.HasOne<Doctor>().WithMany().HasForeignKey(x => x.DoctorId).OnDelete(DeleteBehavior.Cascade);
            // Optimistic concurrency: a save fails if the stored version is not the one that was loaded.
            e.Property(x => x.Version).IsConcurrencyToken();
            e.HasMany(x => x.Blocks).WithOne().HasForeignKey(x => x.DoctorId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<WorkingBlock>(e => e.HasIndex(x => new { x.DoctorId, x.Day }));

        b.Entity<DoctorTimeOff>(e =>
        {
            e.Property(x => x.Note).HasMaxLength(200).IsRequired();
            e.HasOne<Doctor>().WithMany().HasForeignKey(x => x.DoctorId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(x => new { x.DoctorId, x.EndDate });
        });

        b.Entity<PendingAction>(e =>
        {
            e.Property(x => x.UserId).HasMaxLength(100).IsRequired();
            e.Property(x => x.ToolName).HasMaxLength(60).IsRequired();
            e.Property(x => x.ToolUseId).HasMaxLength(100).IsRequired();
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(x => new { x.ConversationId, x.Status });
        });
    }

    public override async Task<int> SaveChangesAsync(CancellationToken ct = default)
    {
        try
        {
            return await base.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException ex)
        {
            throw new BookingAgent.Core.Common.ConcurrencyConflictException(ex);
        }
        catch (DbUpdateException ex) when (IsUniqueViolation(ex))
        {
            // Drop the rejected entities so the context can still be used (e.g. to re-read the winner).
            foreach (var entry in ChangeTracker.Entries().Where(e => e.State == EntityState.Added).ToList())
                entry.State = EntityState.Detached;
            throw new BookingAgent.Core.Common.DuplicateRecordException(ex);
        }
    }

    // SQLite: constraint error 19. SQL Server: 2601 / 2627. Add other providers' codes here.
    private static bool IsUniqueViolation(DbUpdateException ex) => ex.InnerException switch
    {
        SqliteException s => s.SqliteErrorCode == 19 && s.Message.Contains("UNIQUE", StringComparison.OrdinalIgnoreCase),
        { } inner when inner.GetType().Name == "SqlException" =>
            (inner.GetType().GetProperty("Number")?.GetValue(inner) as int?) is 2601 or 2627,
        _ => false,
    };
}
