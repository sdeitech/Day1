using Platform.Domain.Agents;
using Platform.Domain.AI;
using Platform.Domain.Auditing;
using Platform.Domain.Clinical;
using Platform.Domain.Conversations;
using Platform.Domain.Identity;
using Platform.Domain.Logistics;
using Microsoft.EntityFrameworkCore;

namespace Platform.Application.Abstractions.Persistence;

public interface IApplicationDbContext
{
    DbSet<User> Users { get; }
    DbSet<Role> Roles { get; }
    DbSet<UserRole> UserRoles { get; }
    DbSet<RefreshToken> RefreshTokens { get; }
    DbSet<AuditLog> AuditLogs { get; }
    DbSet<Patient> Patients { get; }
    DbSet<ClinicalRecord> ClinicalRecords { get; }
    DbSet<ClinicalRecordVersion> ClinicalRecordVersions { get; }
    DbSet<ClinicalReviewLog> ClinicalReviewLogs { get; }
    DbSet<Customer> Customers { get; }
    DbSet<LogisticsBooking> LogisticsBookings { get; }
    DbSet<LogisticsBookingVersion> LogisticsBookingVersions { get; }
    DbSet<LogisticsReviewLog> LogisticsReviewLogs { get; }
    DbSet<AIProcessingLog> AIProcessingLogs { get; }
    DbSet<AIExtractionFieldResult> AIExtractionFieldResults { get; }
    DbSet<AIUsageLog> AIUsageLogs { get; }
    DbSet<PromptVersion> PromptVersions { get; }
    DbSet<AIProviderConfiguration> AIProviderConfigurations { get; }
    DbSet<WorkflowExecution> WorkflowExecutions { get; }
    DbSet<AgentExecutionLog> AgentExecutionLogs { get; }
    DbSet<ToolExecutionLog> ToolExecutionLogs { get; }
    DbSet<Conversation> Conversations { get; }
    DbSet<ConversationMessage> ConversationMessages { get; }

    Task<int> SaveChangesAsync(CancellationToken cancellationToken = default);
    Task<IAppTransaction> BeginTransactionAsync(CancellationToken cancellationToken = default);
}

/// <summary>Application-level transaction abstraction so the Application layer never references EF Core transactions.</summary>
public interface IAppTransaction : IAsyncDisposable
{
    Task CommitAsync(CancellationToken cancellationToken = default);
    Task RollbackAsync(CancellationToken cancellationToken = default);
}
