using Microsoft.EntityFrameworkCore;

namespace SupportAgent.Data;

public sealed class SupportDbContext(DbContextOptions<SupportDbContext> options) : DbContext(options)
{
    public DbSet<OrderEntity> Orders => Set<OrderEntity>();
    public DbSet<PendingActionEntity> PendingActions => Set<PendingActionEntity>();
    public DbSet<ConversationEntity> Conversations => Set<ConversationEntity>();
    public DbSet<ConversationTurnEntity> ConversationTurns => Set<ConversationTurnEntity>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<OrderEntity>().HasKey(x => x.Id);
        modelBuilder.Entity<OrderEntity>().Property(x => x.Amount).HasPrecision(18, 2);
        modelBuilder.Entity<OrderEntity>().HasIndex(x => new { x.CustomerId, x.Id }).IsUnique();
        modelBuilder.Entity<PendingActionEntity>().HasKey(x => x.Id);
        modelBuilder.Entity<PendingActionEntity>().Property(x => x.Amount).HasPrecision(18, 2);
        modelBuilder.Entity<PendingActionEntity>().HasIndex(x => new { x.CustomerId, x.Status });
        modelBuilder.Entity<ConversationEntity>().HasKey(x => x.Id);
        modelBuilder.Entity<ConversationEntity>().HasIndex(x => new { x.UserId, x.UpdatedAt });
        modelBuilder.Entity<ConversationTurnEntity>().HasOne(x => x.Conversation).WithMany(x => x.Turns)
            .HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<ConversationTurnEntity>().Property(x => x.Text).HasMaxLength(12000);
        base.OnModelCreating(modelBuilder);
    }
}
