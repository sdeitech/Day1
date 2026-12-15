namespace Platform.Application.DTOs;

public sealed record LoginRequest(string Email, string Password);

public sealed record RefreshRequest(string RefreshToken);

public sealed record LogoutRequest(string RefreshToken);

public sealed record AuthenticatedUserDto(Guid Id, string Email, string DisplayName, IReadOnlyList<string> Roles);

public sealed record LoginResponse(
    string AccessToken,
    DateTime AccessTokenExpiresAtUtc,
    string RefreshToken,
    DateTime RefreshTokenExpiresAtUtc,
    AuthenticatedUserDto User);

public sealed record RecentActivityDto(
    Guid Id,
    string Workflow,
    string Title,
    string Status,
    DateTime CreatedAtUtc);

public sealed record ProviderStatusDto(
    string Capability,
    string Provider,
    string Model,
    bool Configured,
    bool IsMock,
    string Message);

public sealed record DashboardSummaryDto(
    int ClinicalRecords,
    int LogisticsBookings,
    int PendingReviews,
    int CompletedRecords,
    int ClinicalDrafts,
    int LogisticsDrafts,
    IReadOnlyList<RecentActivityDto> RecentActivity,
    ProviderStatusDto LlmProvider,
    ProviderStatusDto SpeechProvider,
    DateTime GeneratedAtUtc);

public sealed record PromptInfoDto(string Workflow, string Name, string Version, string Checksum, bool IsActive);

public sealed record UsageSummaryDto(
    int Calls,
    int FailedCalls,
    int MockCalls,
    long? PromptTokens,
    long? CompletionTokens,
    decimal? CostUsd);

public sealed record AIStatusDto(
    ProviderStatusDto Llm,
    ProviderStatusDto Speech,
    IReadOnlyList<PromptInfoDto> Prompts,
    UsageSummaryDto Last24Hours,
    string Environment,
    DateTime CheckedAtUtc);
