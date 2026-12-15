using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Platform.Application.Abstractions.Persistence;
using Platform.Domain.Agents;
using Platform.Domain.AI;
using Platform.Domain.Auditing;
using Platform.Domain.Clinical;
using Platform.Domain.Common;
using Platform.Domain.Conversations;
using Platform.Domain.Identity;
using Platform.Domain.Logistics;
using Platform.Shared.Primitives;

namespace Platform.Infrastructure.Persistence;

/// <summary>
/// EF Core unit of work for PostgreSQL (production) and SQLite (local development and isolated
/// integration tests). The model is configured explicitly so production behaviour does not depend on
/// conventions.
/// </summary>
public sealed class ApplicationDbContext : DbContext, IApplicationDbContext
{
    /// <summary>
    /// Keys of entities this context knows exist in the database: rows materialised by a query
    /// (including navigation collections) and rows saved successfully by this context. EF Core cannot
    /// tell whether a keyed entity discovered in the navigation of an already tracked aggregate is a
    /// new child or an existing row, so it defaults to <see cref="EntityState.Modified"/>. Because all
    /// keys are client-generated UUIDs, that guess produces an UPDATE matching zero rows. This set lets
    /// <see cref="PrepareChanges"/> classify such entities correctly.
    /// </summary>
    private readonly HashSet<(Type EntityType, Guid Id)> _persistedKeys = new();

    public ApplicationDbContext(DbContextOptions<ApplicationDbContext> options) : base(options)
    {
        ChangeTracker.Tracked += OnEntityTracked;
    }

    public DbSet<User> Users => Set<User>();
    public DbSet<Role> Roles => Set<Role>();
    public DbSet<UserRole> UserRoles => Set<UserRole>();
    public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
    public DbSet<Patient> Patients => Set<Patient>();
    public DbSet<ClinicalRecord> ClinicalRecords => Set<ClinicalRecord>();
    public DbSet<ClinicalRecordVersion> ClinicalRecordVersions => Set<ClinicalRecordVersion>();
    public DbSet<ClinicalReviewLog> ClinicalReviewLogs => Set<ClinicalReviewLog>();
    public DbSet<Customer> Customers => Set<Customer>();
    public DbSet<LogisticsBooking> LogisticsBookings => Set<LogisticsBooking>();
    public DbSet<LogisticsBookingVersion> LogisticsBookingVersions => Set<LogisticsBookingVersion>();
    public DbSet<LogisticsReviewLog> LogisticsReviewLogs => Set<LogisticsReviewLog>();
    public DbSet<AIProcessingLog> AIProcessingLogs => Set<AIProcessingLog>();
    public DbSet<AIExtractionFieldResult> AIExtractionFieldResults => Set<AIExtractionFieldResult>();
    public DbSet<AIUsageLog> AIUsageLogs => Set<AIUsageLog>();
    public DbSet<PromptVersion> PromptVersions => Set<PromptVersion>();
    public DbSet<AIProviderConfiguration> AIProviderConfigurations => Set<AIProviderConfiguration>();
    public DbSet<WorkflowExecution> WorkflowExecutions => Set<WorkflowExecution>();
    public DbSet<AgentExecutionLog> AgentExecutionLogs => Set<AgentExecutionLog>();
    public DbSet<ToolExecutionLog> ToolExecutionLogs => Set<ToolExecutionLog>();
    public DbSet<Conversation> Conversations => Set<Conversation>();
    public DbSet<ConversationMessage> ConversationMessages => Set<ConversationMessage>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ConfigureIdentity(modelBuilder);
        ConfigureAuditing(modelBuilder);
        ConfigurePatientsAndClinical(modelBuilder);
        ConfigureLogistics(modelBuilder);
        ConfigureAi(modelBuilder);
        ConfigureAgents(modelBuilder);
        ConfigureConversations(modelBuilder);
    }

    public override int SaveChanges()
    {
        PrepareChanges();
        var affected = base.SaveChanges();
        RememberSavedEntries();
        return affected;
    }

    public override async Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
    {
        PrepareChanges();
        var affected = await base.SaveChangesAsync(cancellationToken);
        RememberSavedEntries();
        return affected;
    }

    public async Task<IAppTransaction> BeginTransactionAsync(CancellationToken cancellationToken = default)
    {
        var transaction = await Database.BeginTransactionAsync(cancellationToken);
        return new EfAppTransaction(transaction);
    }

    private void OnEntityTracked(object? sender, EntityTrackedEventArgs args)
    {
        if (args.FromQuery)
        {
            RememberPersisted(args.Entry);
        }
    }

    private void RememberSavedEntries()
    {
        foreach (var entry in ChangeTracker.Entries())
        {
            if (entry.State is EntityState.Unchanged or EntityState.Modified)
            {
                RememberPersisted(entry);
            }
        }
    }

    private void RememberPersisted(EntityEntry entry)
    {
        if (TryGetSingleGuidKey(entry, out var key))
        {
            _persistedKeys.Add((entry.Metadata.ClrType, key));
        }
    }

    private bool IsKnownPersisted(EntityEntry entry) =>
        !TryGetSingleGuidKey(entry, out var key) || _persistedKeys.Contains((entry.Metadata.ClrType, key));

    private static bool TryGetSingleGuidKey(EntityEntry entry, out Guid key)
    {
        key = default;
        var primaryKey = entry.Metadata.FindPrimaryKey();
        if (primaryKey is null || primaryKey.Properties.Count != 1 ||
            primaryKey.Properties[0].ClrType != typeof(Guid))
        {
            return false;
        }

        if (entry.Property(primaryKey.Properties[0].Name).CurrentValue is not Guid value)
        {
            return false;
        }

        key = value;
        return true;
    }

    private void PrepareChanges()
    {
        foreach (var entry in ChangeTracker.Entries().ToList())
        {
            if (entry.State == EntityState.Modified && !IsKnownPersisted(entry))
            {
                // The entity was never loaded from (or saved to) the database by this context, so it
                // can only be a new row. This is the normal case for a child added to the navigation
                // collection of an already tracked aggregate, e.g. a follow-up conversation message.
                entry.State = EntityState.Added;
            }

            if (entry.State == EntityState.Modified && entry.Entity is ConcurrencyEntity concurrency)
            {
                // Rotate the concurrency token on every successful write. The original value is kept
                // for the WHERE clause so a stale update fails instead of overwriting newer data.
                concurrency.RowVersion = Guid.NewGuid();
                if (entry.Entity is AuditableEntity auditable)
                {
                    auditable.UpdatedAtUtc ??= DateTime.UtcNow;
                }
            }
        }
    }

    private static void ConfigureIdentity(ModelBuilder builder)
    {
        builder.Entity<User>(entity =>
        {
            entity.ToTable("users");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Email).HasMaxLength(300).IsRequired();
            entity.HasIndex(x => x.Email).IsUnique();
            entity.Property(x => x.DisplayName).HasMaxLength(200).IsRequired();
            entity.Property(x => x.PasswordHash).HasMaxLength(500).IsRequired();
            entity.Property(x => x.RowVersion).IsConcurrencyToken();
            entity.Property(x => x.CreatedBy).HasMaxLength(300);
            entity.Property(x => x.UpdatedBy).HasMaxLength(300);
            entity.HasMany(x => x.Roles)
                .WithOne(x => x.User)
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.Navigation(x => x.Roles).HasField("_roles")
                .UsePropertyAccessMode(PropertyAccessMode.Field);
        });

        builder.Entity<Role>(entity =>
        {
            entity.ToTable("roles");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Name).HasMaxLength(100).IsRequired();
            entity.HasIndex(x => x.Name).IsUnique();
            entity.Property(x => x.Description).HasMaxLength(500);
            entity.HasMany(x => x.Users)
                .WithOne(x => x.Role)
                .HasForeignKey(x => x.RoleId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<UserRole>(entity =>
        {
            entity.ToTable("user_roles");
            entity.HasKey(x => new { x.UserId, x.RoleId });
        });

        builder.Entity<RefreshToken>(entity =>
        {
            entity.ToTable("refresh_tokens");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.TokenHash).HasMaxLength(128).IsRequired();
            entity.HasIndex(x => x.TokenHash).IsUnique();
            entity.Property(x => x.CreatedByIp).HasMaxLength(64);
            entity.HasIndex(x => new { x.UserId, x.RevokedAtUtc });
            entity.HasOne(x => x.User)
                .WithMany()
                .HasForeignKey(x => x.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });
    }

    private static void ConfigureAuditing(ModelBuilder builder)
    {
        builder.Entity<AuditLog>(entity =>
        {
            entity.ToTable("audit_logs");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Action).HasMaxLength(150).IsRequired();
            entity.Property(x => x.EntityType).HasMaxLength(150).IsRequired();
            entity.Property(x => x.EntityId).HasMaxLength(100);
            entity.Property(x => x.Details).HasMaxLength(2000);
            entity.Property(x => x.CorrelationId).HasMaxLength(100);
            entity.Property(x => x.IpAddress).HasMaxLength(64);
            entity.HasIndex(x => x.CreatedAtUtc);
            entity.HasIndex(x => new { x.EntityType, x.EntityId });
        });
    }

    private static void ConfigurePatientsAndClinical(ModelBuilder builder)
    {
        builder.Entity<Patient>(entity =>
        {
            entity.ToTable("patients");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.ExternalPatientId).HasMaxLength(100).IsRequired();
            entity.HasIndex(x => x.ExternalPatientId).IsUnique();
            entity.Property(x => x.FullName).HasMaxLength(200).IsRequired();
            entity.Property(x => x.RowVersion).IsConcurrencyToken();
            entity.Property(x => x.Sex).HasConversion<string>().HasMaxLength(20);
        });

        builder.Entity<ClinicalRecord>(entity =>
        {
            entity.ToTable("clinical_records");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.PatientName).HasMaxLength(200);
            entity.Property(x => x.PatientExternalId).HasMaxLength(100);
            entity.Property(x => x.ChiefComplaint).HasMaxLength(1000);
            entity.Property(x => x.Duration).HasMaxLength(100);
            entity.Property(x => x.Diagnosis).HasMaxLength(1000);
            entity.Property(x => x.RawInput).HasMaxLength(20000);
            entity.Property(x => x.Source).HasConversion<string>().HasMaxLength(20);
            entity.Property(x => x.Status).HasConversion<string>().HasMaxLength(30);
            entity.Property(x => x.RejectionReason).HasMaxLength(1000);
            entity.Property(x => x.ClientRequestId).HasMaxLength(100);
            entity.Property(x => x.CreatedBy).HasMaxLength(300);
            entity.Property(x => x.UpdatedBy).HasMaxLength(300);
            entity.Property(x => x.RowVersion).IsConcurrencyToken();
            entity.HasIndex(x => x.Status);
            entity.HasIndex(x => x.CreatedAtUtc);
            entity.HasIndex(x => new { x.ClientRequestId, x.CreatedBy });

            entity.HasOne(x => x.Patient)
                .WithMany(x => x.Records)
                .HasForeignKey(x => x.PatientId)
                .OnDelete(DeleteBehavior.SetNull);

            entity.HasOne(x => x.AIProcessingLog)
                .WithMany()
                .HasForeignKey(x => x.AIProcessingLogId)
                .OnDelete(DeleteBehavior.SetNull);

            entity.HasOne(x => x.Vitals)
                .WithOne()
                .HasForeignKey<ClinicalVitals>("ClinicalRecordId")
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasMany(x => x.History)
                .WithOne()
                .HasForeignKey("ClinicalRecordId")
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasMany(x => x.Medications)
                .WithOne()
                .HasForeignKey(x => x.ClinicalRecordId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasMany(x => x.Investigations)
                .WithOne()
                .HasForeignKey(x => x.ClinicalRecordId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasMany(x => x.Versions)
                .WithOne(x => x.ClinicalRecord)
                .HasForeignKey(x => x.ClinicalRecordId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasMany(x => x.ReviewLogs)
                .WithOne(x => x.ClinicalRecord)
                .HasForeignKey(x => x.ClinicalRecordId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<ClinicalVitals>(entity =>
        {
            entity.ToTable("clinical_vitals");
            entity.HasKey(x => x.Id);
        });

        builder.Entity<ClinicalHistory>(entity =>
        {
            entity.ToTable("clinical_history");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Description).HasMaxLength(500).IsRequired();
        });

        builder.Entity<ClinicalMedication>(entity =>
        {
            entity.ToTable("clinical_medications");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Name).HasMaxLength(200).IsRequired();
            entity.Property(x => x.Dose).HasMaxLength(100);
            entity.Property(x => x.Frequency).HasMaxLength(100);
            entity.Property(x => x.Action).HasConversion<string>().HasMaxLength(20);
            entity.HasIndex(x => x.ClinicalRecordId);
        });

        builder.Entity<ClinicalInvestigation>(entity =>
        {
            entity.ToTable("clinical_investigations");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Name).HasMaxLength(300).IsRequired();
            entity.HasIndex(x => x.ClinicalRecordId);
        });

        builder.Entity<ClinicalRecordVersion>(entity =>
        {
            entity.ToTable("clinical_record_versions");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.SnapshotJson).IsRequired();
            entity.Property(x => x.ChangeReason).HasMaxLength(500);
            entity.Property(x => x.CreatedBy).HasMaxLength(300);
            entity.HasIndex(x => new { x.ClinicalRecordId, x.VersionNumber }).IsUnique();
        });

        builder.Entity<ClinicalReviewLog>(entity =>
        {
            entity.ToTable("clinical_review_logs");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Action).HasConversion<string>().HasMaxLength(30);
            entity.Property(x => x.Notes).HasMaxLength(1000);
            entity.HasIndex(x => x.ClinicalRecordId);
        });
    }

    private static void ConfigureLogistics(ModelBuilder builder)
    {
        builder.Entity<Customer>(entity =>
        {
            entity.ToTable("customers");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Name).HasMaxLength(200).IsRequired();
            entity.Property(x => x.Company).HasMaxLength(200);
            entity.Property(x => x.Phone).HasMaxLength(20);
            entity.Property(x => x.Email).HasMaxLength(300);
            entity.HasIndex(x => x.Name);
            entity.Property(x => x.RowVersion).IsConcurrencyToken();
        });

        builder.Entity<LogisticsBooking>(entity =>
        {
            entity.ToTable("logistics_bookings");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.CustomerName).HasMaxLength(200);
            entity.Property(x => x.Company).HasMaxLength(200);
            entity.Property(x => x.ContactPhone).HasMaxLength(20);
            entity.Property(x => x.ContactEmail).HasMaxLength(300);
            entity.Property(x => x.OriginCity).HasMaxLength(150);
            entity.Property(x => x.OriginPincode).HasMaxLength(6);
            entity.Property(x => x.DestinationCity).HasMaxLength(150);
            entity.Property(x => x.DestinationPincode).HasMaxLength(6);
            entity.Property(x => x.Commodity).HasMaxLength(1000);
            entity.Property(x => x.PackageType).HasMaxLength(100);
            entity.Property(x => x.VehicleType).HasMaxLength(100);
            entity.Property(x => x.WeightKg).HasPrecision(18, 3);
            entity.Property(x => x.RawInput).HasMaxLength(20000);
            entity.Property(x => x.Source).HasConversion<string>().HasMaxLength(20);
            entity.Property(x => x.Status).HasConversion<string>().HasMaxLength(30);
            entity.Property(x => x.CancellationReason).HasMaxLength(1000);
            entity.Property(x => x.ClientRequestId).HasMaxLength(100);
            entity.Property(x => x.CreatedBy).HasMaxLength(300);
            entity.Property(x => x.UpdatedBy).HasMaxLength(300);
            entity.Property(x => x.RowVersion).IsConcurrencyToken();
            entity.HasIndex(x => x.Status);
            entity.HasIndex(x => x.CreatedAtUtc);
            entity.HasIndex(x => new { x.ClientRequestId, x.CreatedBy });

            entity.OwnsOne(x => x.Dimensions, owned =>
            {
                owned.Property(x => x.Length).HasColumnName("dimensions_length").HasPrecision(18, 2);
                owned.Property(x => x.Width).HasColumnName("dimensions_width").HasPrecision(18, 2);
                owned.Property(x => x.Height).HasColumnName("dimensions_height").HasPrecision(18, 2);
                owned.Property(x => x.Unit).HasColumnName("dimensions_unit").HasMaxLength(2);
            });

            entity.HasOne(x => x.Customer)
                .WithMany(x => x.Bookings)
                .HasForeignKey(x => x.CustomerId)
                .OnDelete(DeleteBehavior.SetNull);

            entity.HasOne(x => x.AIProcessingLog)
                .WithMany()
                .HasForeignKey(x => x.AIProcessingLogId)
                .OnDelete(DeleteBehavior.SetNull);

            entity.HasMany(x => x.Versions)
                .WithOne(x => x.LogisticsBooking)
                .HasForeignKey(x => x.LogisticsBookingId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasMany(x => x.ReviewLogs)
                .WithOne(x => x.LogisticsBooking)
                .HasForeignKey(x => x.LogisticsBookingId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<LogisticsBookingVersion>(entity =>
        {
            entity.ToTable("logistics_booking_versions");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.SnapshotJson).IsRequired();
            entity.Property(x => x.ChangeReason).HasMaxLength(500);
            entity.Property(x => x.CreatedBy).HasMaxLength(300);
            entity.HasIndex(x => new { x.LogisticsBookingId, x.VersionNumber }).IsUnique();
        });

        builder.Entity<LogisticsReviewLog>(entity =>
        {
            entity.ToTable("logistics_review_logs");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Action).HasConversion<string>().HasMaxLength(30);
            entity.Property(x => x.Notes).HasMaxLength(1000);
            entity.HasIndex(x => x.LogisticsBookingId);
        });
    }

    private static void ConfigureAi(ModelBuilder builder)
    {
        builder.Entity<AIProcessingLog>(entity =>
        {
            entity.ToTable("ai_processing_logs");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Workflow).HasConversion<string>().HasMaxLength(20);
            entity.Property(x => x.Operation).HasMaxLength(100).IsRequired();
            entity.Property(x => x.InputHash).HasMaxLength(64).IsRequired();
            entity.Property(x => x.Provider).HasMaxLength(100).IsRequired();
            entity.Property(x => x.Model).HasMaxLength(150).IsRequired();
            entity.Property(x => x.PromptVersion).HasMaxLength(50).IsRequired();
            entity.Property(x => x.ErrorCode).HasMaxLength(100);
            entity.Property(x => x.ErrorMessage).HasMaxLength(500);
            entity.Property(x => x.CorrelationId).HasMaxLength(100);
            entity.Property(x => x.CostUsd).HasPrecision(18, 6);
            entity.HasIndex(x => x.CreatedAtUtc);
            entity.HasIndex(x => new { x.Workflow, x.Succeeded });
            entity.HasMany(x => x.FieldResults)
                .WithOne(x => x.ProcessingLog)
                .HasForeignKey(x => x.ProcessingLogId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<AIExtractionFieldResult>(entity =>
        {
            entity.ToTable("ai_extraction_fields");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.FieldPath).HasMaxLength(200).IsRequired();
            entity.Property(x => x.Value).HasMaxLength(4000);
            entity.Property(x => x.Evidence).HasMaxLength(1000);
            entity.Property(x => x.Status).HasConversion<string>().HasMaxLength(30);
            entity.HasIndex(x => x.ProcessingLogId);
        });

        builder.Entity<AIUsageLog>(entity =>
        {
            entity.ToTable("ai_usage_logs");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Provider).HasMaxLength(100).IsRequired();
            entity.Property(x => x.Model).HasMaxLength(150).IsRequired();
            entity.Property(x => x.Operation).HasMaxLength(100).IsRequired();
            entity.Property(x => x.CostUsd).HasPrecision(18, 6);
            entity.HasIndex(x => x.CreatedAtUtc);
        });

        builder.Entity<PromptVersion>(entity =>
        {
            entity.ToTable("prompt_versions");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Workflow).HasConversion<string>().HasMaxLength(20);
            entity.Property(x => x.Name).HasMaxLength(100).IsRequired();
            entity.Property(x => x.Version).HasMaxLength(50).IsRequired();
            entity.Property(x => x.Checksum).HasMaxLength(128).IsRequired();
            entity.HasIndex(x => new { x.Workflow, x.Name, x.Version }).IsUnique();
        });

        builder.Entity<AIProviderConfiguration>(entity =>
        {
            entity.ToTable("ai_provider_configurations");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Capability).HasMaxLength(50).IsRequired();
            entity.Property(x => x.Provider).HasConversion<string>().HasMaxLength(30);
            entity.Property(x => x.Model).HasMaxLength(150).IsRequired();
            entity.Property(x => x.BaseUrl).HasMaxLength(500);
            entity.Property(x => x.SecretReference).HasMaxLength(200);
            entity.HasIndex(x => x.Capability).IsUnique();
        });
    }

    private static void ConfigureAgents(ModelBuilder builder)
    {
        builder.Entity<WorkflowExecution>(entity =>
        {
            entity.ToTable("workflow_executions");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Workflow).HasConversion<string>().HasMaxLength(20);
            entity.Property(x => x.Intent).HasMaxLength(150).IsRequired();
            entity.Property(x => x.InputType).HasConversion<string>().HasMaxLength(20);
            entity.Property(x => x.Status).HasConversion<string>().HasMaxLength(40);
            entity.Property(x => x.InputHash).HasMaxLength(64).IsRequired();
            entity.Property(x => x.CorrelationId).HasMaxLength(100);
            entity.Property(x => x.ErrorCode).HasMaxLength(100);
            entity.Property(x => x.ErrorMessage).HasMaxLength(1000);
            entity.HasIndex(x => x.StartedAtUtc);
            entity.HasIndex(x => new { x.Workflow, x.Status });
            entity.HasMany(x => x.AgentLogs)
                .WithOne(x => x.WorkflowExecution)
                .HasForeignKey(x => x.WorkflowExecutionId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasMany(x => x.ToolLogs)
                .WithOne(x => x.WorkflowExecution)
                .HasForeignKey(x => x.WorkflowExecutionId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<AgentExecutionLog>(entity =>
        {
            entity.ToTable("agent_execution_logs");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.AgentName).HasMaxLength(100).IsRequired();
            entity.Property(x => x.Status).HasConversion<string>().HasMaxLength(20);
            entity.Property(x => x.Detail).HasMaxLength(2000);
            entity.HasIndex(x => x.WorkflowExecutionId);
        });

        builder.Entity<ToolExecutionLog>(entity =>
        {
            entity.ToTable("tool_execution_logs");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.ToolName).HasMaxLength(100).IsRequired();
            entity.Property(x => x.ArgumentsSummary).HasMaxLength(1000).IsRequired();
            entity.Property(x => x.ResultSummary).HasMaxLength(2000);
            entity.Property(x => x.Status).HasConversion<string>().HasMaxLength(20);
            entity.HasIndex(x => x.WorkflowExecutionId);
        });
    }

    private static void ConfigureConversations(ModelBuilder builder)
    {
        builder.Entity<Conversation>(entity =>
        {
            entity.ToTable("conversations");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Workflow).HasConversion<string>().HasMaxLength(20);
            entity.Property(x => x.Status).HasConversion<string>().HasMaxLength(30);
            entity.Property(x => x.InputType).HasConversion<string>().HasMaxLength(20);
            entity.Property(x => x.FormJson).IsRequired();
            entity.Property(x => x.FieldStateJson).IsRequired();
            entity.Property(x => x.WarningsJson).IsRequired();
            entity.Property(x => x.PendingFieldPath).HasMaxLength(200);
            entity.Property(x => x.PendingQuestion).HasMaxLength(1000);
            entity.Property(x => x.Summary).HasMaxLength(4000);
            entity.Property(x => x.ResultType).HasMaxLength(100);
            entity.Property(x => x.CreatedBy).HasMaxLength(300);
            entity.Property(x => x.UpdatedBy).HasMaxLength(300);
            entity.Property(x => x.RowVersion).IsConcurrencyToken();
            entity.HasIndex(x => new { x.UserId, x.Status });
            entity.HasIndex(x => x.UpdatedAtUtc);
            entity.HasMany(x => x.Messages)
                .WithOne(x => x.Conversation)
                .HasForeignKey(x => x.ConversationId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<ConversationMessage>(entity =>
        {
            entity.ToTable("conversation_messages");
            entity.HasKey(x => x.Id);
            entity.Property(x => x.Role).HasConversion<string>().HasMaxLength(20);
            entity.Property(x => x.Content).HasMaxLength(20000).IsRequired();
            entity.Property(x => x.InputType).HasConversion<string>().HasMaxLength(20);
            entity.Property(x => x.ExtractionJson);
            entity.Property(x => x.UpdatedFieldsJson);
            entity.Property(x => x.MissingFieldsJson);
            entity.Property(x => x.Question).HasMaxLength(1000);
            entity.HasIndex(x => new { x.ConversationId, x.Sequence });
        });
    }
}

/// <summary>Adapts EF Core's transaction to the application abstraction.</summary>
internal sealed class EfAppTransaction : IAppTransaction
{
    private readonly Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction _transaction;

    public EfAppTransaction(Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction transaction)
    {
        _transaction = transaction;
    }

    public Task CommitAsync(CancellationToken cancellationToken = default) =>
        _transaction.CommitAsync(cancellationToken);

    public Task RollbackAsync(CancellationToken cancellationToken = default) =>
        _transaction.RollbackAsync(cancellationToken);

    public ValueTask DisposeAsync() => _transaction.DisposeAsync();
}
