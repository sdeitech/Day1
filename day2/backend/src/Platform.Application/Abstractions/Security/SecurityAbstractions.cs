using Platform.Domain.Identity;

namespace Platform.Application.Abstractions.Security;

public interface ICurrentUser
{
    Guid? UserId { get; }
    string? Email { get; }
    string? DisplayName { get; }
    string? IpAddress { get; }
    string? CorrelationId { get; }
    bool IsAuthenticated { get; }
    bool IsInRole(string roleName);
}

public interface IPasswordHasher
{
    string Hash(string password);
    bool Verify(string password, string hash);
}

public sealed record AccessToken(string Token, DateTime ExpiresAtUtc);

public sealed record RefreshTokenPair(string RawToken, string Hash, DateTime ExpiresAtUtc);

public interface ITokenService
{
    AccessToken CreateAccessToken(User user);
    RefreshTokenPair CreateRefreshToken();
    string HashRefreshToken(string rawToken);
}

public sealed record AuthenticatedUser(Guid Id, string Email, string DisplayName, IReadOnlyList<string> Roles);

public sealed record LoginResult(
    string AccessToken,
    DateTime AccessTokenExpiresAtUtc,
    string RefreshToken,
    DateTime RefreshTokenExpiresAtUtc,
    AuthenticatedUser User);

public interface IAuthService
{
    Task<LoginResult> LoginAsync(string email, string password, string? ipAddress, CancellationToken cancellationToken);
    Task<LoginResult> RefreshAsync(string refreshToken, string? ipAddress, CancellationToken cancellationToken);
    Task LogoutAsync(string refreshToken, CancellationToken cancellationToken);
    Task<AuthenticatedUser> GetCurrentAsync(CancellationToken cancellationToken);
}
