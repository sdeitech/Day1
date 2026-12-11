using System.Linq.Expressions;
using Agent.Application.Abstractions;
using Agent.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Agent.Infrastructure.Persistence;

/// <summary>
/// PostgreSQL persistence. Every tenant-scoped entity gets a global query filter on the current tenant,
/// and writes for another tenant are rejected (defence against cross-tenant access).
/// </summary>
public sealed class AgentDbContext(DbContextOptions<AgentDbContext> options, ITenantContext tenant) : DbContext(options), IAgentDbContext
{
    /// <summary>Evaluated per query by the global filters.</summary>
    public string CurrentTenantId => tenant.TenantId;

    public DbSet<Tenant> Tenants => Set<Tenant>();
    public DbSet<AgentConfiguration> AgentConfigurations => Set<AgentConfiguration>();
    public DbSet<AgentPromptVersion> AgentPromptVersions => Set<AgentPromptVersion>();
    public DbSet<AgentTool> AgentTools => Set<AgentTool>();
    public DbSet<AgentToolPermission> AgentToolPermissions => Set<AgentToolPermission>();
    public DbSet<Conversation> Conversations => Set<Conversation>();
    public DbSet<ConversationMessage> ConversationMessages => Set<ConversationMessage>();
    public DbSet<ConversationSession> ConversationSessions => Set<ConversationSession>();
    public DbSet<WorkflowInstance> WorkflowInstances => Set<WorkflowInstance>();
    public DbSet<ToolExecutionLog> ToolExecutionLogs => Set<ToolExecutionLog>();
    public DbSet<BookingTransaction> BookingTransactions => Set<BookingTransaction>();
    public DbSet<ConfirmationRecord> ConfirmationRecords => Set<ConfirmationRecord>();
    public DbSet<IdempotencyRecord> IdempotencyRecords => Set<IdempotencyRecord>();
    public DbSet<HumanHandoverRequest> HumanHandoverRequests => Set<HumanHandoverRequest>();
    public DbSet<KnowledgeDocument> KnowledgeDocuments => Set<KnowledgeDocument>();
    public DbSet<KnowledgeChunk> KnowledgeChunks => Set<KnowledgeChunk>();
    public DbSet<AgentUsageMetric> AgentUsageMetrics => Set<AgentUsageMetric>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
    public DbSet<AgentFeedback> AgentFeedback => Set<AgentFeedback>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Tenant>(e =>
        {
            e.ToTable("tenants");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).HasMaxLength(64);
            e.Property(x => x.Name).HasMaxLength(200).IsRequired();
        });

        b.Entity<AgentConfiguration>(e =>
        {
            e.ToTable("agent_configurations");
            Tenanted(e);
            e.HasIndex(x => new { x.TenantId, x.Key }).IsUnique();
            e.Property(x => x.Key).HasMaxLength(64).IsRequired();
            e.Property(x => x.Name).HasMaxLength(200).IsRequired();
            e.Property(x => x.Description).HasMaxLength(2000);
            e.Property(x => x.AgentType).HasMaxLength(64).IsRequired();
            e.Property(x => x.LlmProvider).HasMaxLength(64);
            e.Property(x => x.Model).HasMaxLength(128);
            e.Property(x => x.BusinessHours).HasMaxLength(500);
            e.Property(x => x.WelcomeMessage).HasMaxLength(2000);
            e.Property(x => x.IntegrationMode).HasConversion<string>().HasMaxLength(16);
            e.Property(x => x.RowVersion).IsRowVersion();
            e.HasMany(x => x.Prompts).WithOne().HasForeignKey(p => p.AgentConfigurationId).OnDelete(DeleteBehavior.Cascade);
            e.HasMany(x => x.Tools).WithOne().HasForeignKey(t => t.AgentConfigurationId).OnDelete(DeleteBehavior.Cascade);
            e.ToTable(t => t.HasCheckConstraint("ck_agent_iterations", "\"MaxIterations\" BETWEEN 1 AND 20"));
        });

        b.Entity<AgentPromptVersion>(e =>
        {
            e.ToTable("agent_prompt_versions");
            Tenanted(e);
            e.HasIndex(x => new { x.AgentConfigurationId, x.VersionNumber }).IsUnique();
            e.Property(x => x.Content).IsRequired();
            e.Property(x => x.Notes).HasMaxLength(1000);
            e.Property(x => x.CreatedBy).HasMaxLength(128);
        });

        b.Entity<AgentTool>(e =>
        {
            e.ToTable("agent_tools");
            Tenanted(e);
            e.HasIndex(x => new { x.AgentConfigurationId, x.Name }).IsUnique();
            e.Property(x => x.Name).HasMaxLength(100).IsRequired();
            e.HasMany(x => x.Permissions).WithOne().HasForeignKey(p => p.AgentToolId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<AgentToolPermission>(e =>
        {
            e.ToTable("agent_tool_permissions");
            Tenanted(e);
            e.HasIndex(x => new { x.AgentToolId, x.Role }).IsUnique();
            e.Property(x => x.Role).HasMaxLength(64).IsRequired();
        });

        b.Entity<Conversation>(e =>
        {
            e.ToTable("conversations");
            Tenanted(e);
            e.HasIndex(x => new { x.TenantId, x.UserId, x.LastActivityAt });
            e.HasIndex(x => new { x.TenantId, x.AgentKey, x.Status });
            e.Property(x => x.AgentKey).HasMaxLength(64);
            e.Property(x => x.UserId).HasMaxLength(128);
            e.Property(x => x.Channel).HasMaxLength(16);
            e.Property(x => x.Language).HasMaxLength(16);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(16);
            e.Property(x => x.RowVersion).IsRowVersion();
            e.HasOne<AgentConfiguration>().WithMany().HasForeignKey(x => x.AgentConfigurationId).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<ConversationMessage>(e =>
        {
            e.ToTable("conversation_messages");
            Tenanted(e);
            e.HasIndex(x => new { x.ConversationId, x.Sequence });
            e.HasIndex(x => x.CreatedAt);
            e.Property(x => x.Role).HasConversion<string>().HasMaxLength(16);
            e.Property(x => x.ToolCallId).HasMaxLength(128);
            e.Property(x => x.ToolName).HasMaxLength(100);
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<ConversationSession>(e =>
        {
            e.ToTable("conversation_sessions");
            Tenanted(e);
            e.HasIndex(x => x.ConversationId);
            e.Property(x => x.UserId).HasMaxLength(128);
            e.Property(x => x.Channel).HasMaxLength(16);
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<WorkflowInstance>(e =>
        {
            e.ToTable("workflow_instances");
            Tenanted(e);
            e.HasIndex(x => x.ConversationId).IsUnique();
            e.Property(x => x.State).HasConversion<string>().HasMaxLength(40);
            e.Property(x => x.Intent).HasMaxLength(100);
            e.Property(x => x.CollectedDataJson).HasColumnType(JsonType);
            e.Property(x => x.VerifiedSubjectId).HasMaxLength(128);
            e.Property(x => x.VerifiedSubjectType).HasMaxLength(64);
            e.Property(x => x.LastTransactionReference).HasMaxLength(128);
            e.Property(x => x.RowVersion).IsRowVersion();
            e.HasOne<Conversation>().WithMany().HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<ToolExecutionLog>(e =>
        {
            e.ToTable("tool_execution_logs");
            Tenanted(e);
            e.HasIndex(x => new { x.ConversationId, x.CreatedAt });
            e.HasIndex(x => new { x.TenantId, x.ToolName, x.CreatedAt });
            e.Property(x => x.AgentKey).HasMaxLength(64);
            e.Property(x => x.ToolName).HasMaxLength(100);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(24);
            e.Property(x => x.ErrorCode).HasMaxLength(100);
            e.Property(x => x.CorrelationId).HasMaxLength(64);
        });

        b.Entity<BookingTransaction>(e =>
        {
            e.ToTable("booking_transactions");
            Tenanted(e);
            e.HasIndex(x => new { x.TenantId, x.IdempotencyKey }).IsUnique();
            e.HasIndex(x => new { x.TenantId, x.Status });
            e.HasIndex(x => x.ExternalReference);
            e.HasIndex(x => x.ConfirmationRecordId);
            e.Property(x => x.AgentKey).HasMaxLength(64);
            e.Property(x => x.Kind).HasConversion<string>().HasMaxLength(32);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(24);
            e.Property(x => x.IdempotencyKey).HasMaxLength(128).IsRequired();
            e.Property(x => x.ExternalReference).HasMaxLength(128);
            e.Property(x => x.RequestHash).HasMaxLength(128);
            e.Property(x => x.Currency).HasMaxLength(3);
            e.Property(x => x.Amount).HasPrecision(18, 2);
            e.Property(x => x.RowVersion).IsRowVersion();
        });

        b.Entity<ConfirmationRecord>(e =>
        {
            e.ToTable("confirmation_records");
            Tenanted(e);
            e.HasIndex(x => new { x.ConversationId, x.Status });
            e.Property(x => x.Kind).HasMaxLength(40);
            e.Property(x => x.CommitToolName).HasMaxLength(100);
            // Stored as exact text (not jsonb): jsonb normalises key order/whitespace, which would break the payload hash.
            e.Property(x => x.PayloadJson).HasColumnType("text");
            e.Property(x => x.DetailsJson).HasColumnType("text");
            e.Property(x => x.PayloadHash).HasMaxLength(128);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(16);
            e.Property(x => x.DecidedBy).HasMaxLength(128);
            e.Property(x => x.DecisionChannel).HasMaxLength(16);
            e.Property(x => x.RowVersion).IsRowVersion();
        });

        b.Entity<IdempotencyRecord>(e =>
        {
            e.ToTable("idempotency_records");
            Tenanted(e);
            e.HasIndex(x => new { x.TenantId, x.Scope, x.Key }).IsUnique();
            e.HasIndex(x => x.ExpiresAt);
            e.Property(x => x.Key).HasMaxLength(128).IsRequired();
            e.Property(x => x.Scope).HasMaxLength(100);
            e.Property(x => x.RequestHash).HasMaxLength(128);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(16);
        });

        b.Entity<HumanHandoverRequest>(e =>
        {
            e.ToTable("human_handover_requests");
            Tenanted(e);
            e.HasIndex(x => new { x.TenantId, x.Status, x.Priority });
            e.HasIndex(x => x.ConversationId);
            e.Property(x => x.AgentKey).HasMaxLength(64);
            e.Property(x => x.Reason).HasMaxLength(500);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(16);
            e.Property(x => x.Priority).HasConversion<string>().HasMaxLength(16);
            e.Property(x => x.AssignedTo).HasMaxLength(128);
            e.Property(x => x.ResolutionNotes).HasMaxLength(1000);
        });

        b.Entity<KnowledgeDocument>(e =>
        {
            e.ToTable("knowledge_documents");
            Tenanted(e);
            e.HasIndex(x => new { x.TenantId, x.AgentKey, x.IsDeleted });
            e.Property(x => x.AgentKey).HasMaxLength(64);
            e.Property(x => x.Title).HasMaxLength(300);
            e.Property(x => x.FileName).HasMaxLength(300);
            e.Property(x => x.ContentType).HasMaxLength(100);
            e.Property(x => x.ContentHash).HasMaxLength(128);
            e.Property(x => x.Status).HasConversion<string>().HasMaxLength(16);
            e.Property(x => x.CreatedBy).HasMaxLength(128);
            e.HasMany(x => x.Chunks).WithOne().HasForeignKey(c => c.DocumentId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<KnowledgeChunk>(e =>
        {
            e.ToTable("knowledge_chunks");
            Tenanted(e);
            e.HasIndex(x => new { x.TenantId, x.AgentKey });
            e.HasIndex(x => new { x.DocumentId, x.ChunkIndex }).IsUnique();
            e.Property(x => x.AgentKey).HasMaxLength(64);
        });

        b.Entity<AgentUsageMetric>(e =>
        {
            e.ToTable("agent_usage_metrics");
            Tenanted(e);
            e.HasIndex(x => new { x.TenantId, x.AgentKey, x.CreatedAt });
            e.Property(x => x.AgentKey).HasMaxLength(64);
            e.Property(x => x.Provider).HasMaxLength(64);
            e.Property(x => x.Model).HasMaxLength(128);
            e.Property(x => x.EstimatedCost).HasPrecision(18, 6);
        });

        b.Entity<AuditLog>(e =>
        {
            e.ToTable("audit_logs");
            Tenanted(e);
            e.HasIndex(x => new { x.TenantId, x.CreatedAt });
            e.Property(x => x.UserId).HasMaxLength(128);
            e.Property(x => x.Action).HasMaxLength(100);
            e.Property(x => x.EntityType).HasMaxLength(100);
            e.Property(x => x.EntityId).HasMaxLength(128);
            e.Property(x => x.DetailsJson).HasColumnType(JsonType);
            e.Property(x => x.CorrelationId).HasMaxLength(64);
        });

        b.Entity<AgentFeedback>(e =>
        {
            e.ToTable("agent_feedback");
            Tenanted(e);
            e.HasIndex(x => x.ConversationId);
            e.Property(x => x.UserId).HasMaxLength(128);
            e.Property(x => x.Comment).HasMaxLength(2000);
            e.ToTable(t => t.HasCheckConstraint("ck_feedback_rating", "\"Rating\" IN (-1, 1)"));
        });

        foreach (var entityType in b.Model.GetEntityTypes().Where(t => typeof(ITenantScoped).IsAssignableFrom(t.ClrType)))
        {
            var method = typeof(AgentDbContext).GetMethod(nameof(ApplyTenantFilter), System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!
                .MakeGenericMethod(entityType.ClrType);
            method.Invoke(this, [b]);
        }
    }

    private string JsonType => Database.ProviderName?.Contains("Npgsql") == true ? "jsonb" : "text";

    private static void Tenanted<T>(EntityTypeBuilder<T> e) where T : TenantEntity
    {
        e.HasKey(x => x.Id);
        e.Property(x => x.TenantId).HasMaxLength(64).IsRequired();
        e.HasOne<Tenant>().WithMany().HasForeignKey(x => x.TenantId).OnDelete(DeleteBehavior.Restrict);
    }

    private void ApplyTenantFilter<T>(ModelBuilder b) where T : class, ITenantScoped
    {
        Expression<Func<T, bool>> filter = e => e.TenantId == CurrentTenantId;
        b.Entity<T>().HasQueryFilter(filter);
    }

    public override Task<int> SaveChangesAsync(CancellationToken ct = default)
    {
        foreach (var entry in ChangeTracker.Entries<ITenantScoped>())
        {
            if (entry.State == EntityState.Added && string.IsNullOrEmpty(entry.Entity.TenantId))
                entry.Entity.TenantId = CurrentTenantId;
            if (entry.State is EntityState.Added or EntityState.Modified or EntityState.Deleted
                && !string.IsNullOrEmpty(CurrentTenantId) && entry.Entity.TenantId != CurrentTenantId)
                throw new InvalidOperationException("Cross-tenant write blocked.");
        }
        return base.SaveChangesAsync(ct);
    }
}
