using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Platform.Application.Abstractions.Persistence;
using Platform.Application.Abstractions.Security;
using Platform.Application.Configuration;
using Platform.Application.DTOs;
using Platform.Domain.Identity;
using Platform.Shared.Primitives;

namespace Platform.Application.Services.Identity;

public sealed class AuthService : IAuthService
{
    private readonly IApplicationDbContext _db;
    private readonly IPasswordHasher _hasher;
    private readonly ITokenService _tokens;
    private readonly ICurrentUser _currentUser;
    private readonly AuditTrail _auditTrail;
    private readonly JwtOptions _jwt;

    public AuthService(IApplicationDbContext db, IPasswordHasher hasher, ITokenService tokens,
        ICurrentUser currentUser, AuditTrail audit, IOptions<JwtOptions> jwt)
    {
        _db = db;
        _hasher = hasher;
        _tokens = tokens;
        _currentUser = currentUser;
        _auditTrail = audit;
        _jwt = jwt.Value;
    }

    public async Task<LoginResult> LoginAsync(string email, string password, string? ipAddress,
        CancellationToken cancellationToken)
    {
        var normalized = (email ?? string.Empty).Trim().ToLowerInvariant();
        var user = await _db.Users
            .Include(u => u.Roles)
            .ThenInclude(r => r.Role)
            .FirstOrDefaultAsync(u => u.Email == normalized, cancellationToken);

        if (user is null || !_hasher.Verify(password, user.PasswordHash))
        {
            throw new UnauthorizedException("Invalid email or password.");
        }

        if (!user.IsActive)
        {
            throw new ForbiddenException("This account is disabled. Contact an administrator.");
        }

        user.RecordLogin(DateTime.UtcNow);
        var result = IssueTokens(user, ipAddress);
        _auditTrail.Add("auth.login", "User", user.Id.ToString());
        await _db.SaveChangesAsync(cancellationToken);
        return result;
    }

    public async Task<LoginResult> RefreshAsync(string refreshToken, string? ipAddress,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(refreshToken))
        {
            throw new UnauthorizedException("A refresh token is required.");
        }

        var hash = _tokens.HashRefreshToken(refreshToken);
        var stored = await _db.RefreshTokens
            .Include(t => t.User)
            .ThenInclude(u => u.Roles)
            .ThenInclude(r => r.Role)
            .FirstOrDefaultAsync(t => t.TokenHash == hash, cancellationToken);

        if (stored is null)
        {
            throw new UnauthorizedException("The refresh token is invalid.");
        }

        if (stored.RevokedAtUtc is not null)
        {
            // Reuse of a rotated token is a strong signal of theft: revoke every active token for the user.
            var active = await _db.RefreshTokens
                .Where(t => t.UserId == stored.UserId && t.RevokedAtUtc == null)
                .ToListAsync(cancellationToken);
            foreach (var token in active)
            {
                token.Revoke(null, DateTime.UtcNow);
            }

            await _db.SaveChangesAsync(cancellationToken);
            throw new UnauthorizedException("The refresh token has been revoked. Sign in again.");
        }

        if (!stored.IsActive(DateTime.UtcNow))
        {
            throw new UnauthorizedException("The refresh token has expired. Sign in again.");
        }

        var newPair = _tokens.CreateRefreshToken();
        stored.Revoke(newPair.Hash, DateTime.UtcNow);
        _db.RefreshTokens.Add(new RefreshToken(stored.UserId, newPair.Hash, newPair.ExpiresAtUtc, ipAddress));

        var access = _tokens.CreateAccessToken(stored.User);
        _auditTrail.Add("auth.refresh", "User", stored.UserId.ToString());
        await _db.SaveChangesAsync(cancellationToken);

        return new LoginResult(access.Token, access.ExpiresAtUtc, newPair.RawToken, newPair.ExpiresAtUtc,
            ToAuthenticated(stored.User));
    }

    public async Task LogoutAsync(string refreshToken, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(refreshToken))
        {
            return;
        }

        var hash = _tokens.HashRefreshToken(refreshToken);
        var stored = await _db.RefreshTokens.FirstOrDefaultAsync(t => t.TokenHash == hash, cancellationToken);
        if (stored is { RevokedAtUtc: null })
        {
            stored.Revoke(null, DateTime.UtcNow);
            _auditTrail.Add("auth.logout", "User", stored.UserId.ToString());
            await _db.SaveChangesAsync(cancellationToken);
        }
    }

    public async Task<AuthenticatedUser> GetCurrentAsync(CancellationToken cancellationToken)
    {
        if (!_currentUser.UserId.HasValue)
        {
            throw new UnauthorizedException("Not signed in.");
        }

        var user = await _db.Users.Include(u => u.Roles).ThenInclude(r => r.Role)
                       .FirstOrDefaultAsync(u => u.Id == _currentUser.UserId.Value, cancellationToken)
                   ?? throw new UnauthorizedException("The user no longer exists.");

        return ToAuthenticated(user);
    }

    private LoginResult IssueTokens(User user, string? ipAddress)
    {
        var access = _tokens.CreateAccessToken(user);
        var refresh = _tokens.CreateRefreshToken();
        _db.RefreshTokens.Add(new RefreshToken(user.Id, refresh.Hash, refresh.ExpiresAtUtc, ipAddress));
        return new LoginResult(access.Token, access.ExpiresAtUtc, refresh.RawToken, refresh.ExpiresAtUtc,
            ToAuthenticated(user));
    }

    private static AuthenticatedUser ToAuthenticated(User user) =>
        new(user.Id, user.Email, user.DisplayName,
            user.Roles.Select(r => r.Role.Name).OrderBy(x => x).ToList());
}
