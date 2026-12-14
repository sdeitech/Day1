using System.Text.RegularExpressions;
using BookingAgent.Application.Abstractions;
using BookingAgent.Application.Common;
using BookingAgent.Application.Contracts;
using BookingAgent.Domain.Entities;
using BookingAgent.Domain.Enums;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace BookingAgent.Application.Services;

public partial class AuthService
{
    [GeneratedRegex(@"^[^@\s]+@[^@\s]+\.[^@\s]+$")] private static partial Regex EmailRx();

    private readonly IAppDbContext _db;
    private readonly ITokenService _tokens;
    private readonly PasswordHasher<AppUser> _hasher = new();

    public AuthService(IAppDbContext db, ITokenService tokens) { _db = db; _tokens = tokens; }

    public async Task<Result<AuthResponse>> RegisterAsync(RegisterRequest req, CancellationToken ct)
    {
        var issues = new List<ValidationIssue>();
        if (string.IsNullOrWhiteSpace(req.Email) || req.Email.Length > 200 || !EmailRx().IsMatch(req.Email)) issues.Add(new("INVALID_EMAIL", "email", "Enter a valid e-mail address."));
        if (string.IsNullOrWhiteSpace(req.FullName) || req.FullName.Trim().Length < 2) issues.Add(new("INVALID_NAME", "fullName", "Enter your full name."));
        if (req.Password is null || req.Password.Length < 10 || !req.Password.Any(char.IsUpper) || !req.Password.Any(char.IsLower) || !req.Password.Any(char.IsDigit))
            issues.Add(new("WEAK_PASSWORD", "password", "Password must be at least 10 characters and include upper case, lower case and a digit."));
        if (issues.Count > 0) return Result<AuthResponse>.Invalid(issues);

        var email = req.Email.Trim().ToLowerInvariant();
        if (await _db.Users.AnyAsync(u => u.Email == email, ct))
            return Result<AuthResponse>.Fail(ErrorCodes.Conflict, "An account with this e-mail already exists.");

        var user = new AppUser { Email = email, FullName = req.FullName.Trim(), Phone = req.Phone?.Trim(), TimeZoneId = TimeZones.Find(req.TimeZoneId).Id, Role = UserRole.Customer };
        user.PasswordHash = _hasher.HashPassword(user, req.Password!);
        _db.Users.Add(user);
        await _db.SaveChangesAsync(ct);
        return Result<AuthResponse>.Ok(Issue(user));
    }

    public async Task<Result<AuthResponse>> LoginAsync(LoginRequest req, CancellationToken ct)
    {
        var email = (req.Email ?? "").Trim().ToLowerInvariant();
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Email == email && u.IsActive, ct);
        // Same error for unknown user and wrong password: no account enumeration.
        var bad = Result<AuthResponse>.Fail(ErrorCodes.Unauthorized, "Invalid e-mail or password.");
        if (user == null) { _hasher.HashPassword(new AppUser(), req.Password ?? ""); return bad; }
        var v = _hasher.VerifyHashedPassword(user, user.PasswordHash, req.Password ?? "");
        if (v == PasswordVerificationResult.Failed) return bad;
        if (v == PasswordVerificationResult.SuccessRehashNeeded) { user.PasswordHash = _hasher.HashPassword(user, req.Password!); await _db.SaveChangesAsync(ct); }
        return Result<AuthResponse>.Ok(Issue(user));
    }

    /// <summary>Demo mode only (Demo:Anonymous). Issues a token for the seeded demo user without credentials.</summary>
    public async Task<Result<AuthResponse>> IssueForEmailAsync(string email, CancellationToken ct)
    {
        var user = await _db.Users.FirstOrDefaultAsync(u => u.Email == email && u.IsActive, ct);
        return user == null ? Result<AuthResponse>.Fail(ErrorCodes.NotFound, "Demo user is not seeded.") : Result<AuthResponse>.Ok(Issue(user));
    }

    public async Task<Result<UserDto>> GetProfileAsync(Guid userId, CancellationToken ct)
    {
        var u = await _db.Users.AsNoTracking().FirstOrDefaultAsync(x => x.Id == userId, ct);
        return u == null ? Result<UserDto>.Fail(ErrorCodes.NotFound, "User not found.") : Result<UserDto>.Ok(ToDto(u));
    }

    private AuthResponse Issue(AppUser u) { var (t, exp) = _tokens.Create(u); return new AuthResponse(t, exp, ToDto(u)); }

    public static UserDto ToDto(AppUser u) => new(u.Id, u.Email, u.FullName, u.Phone, u.Role.ToString().ToUpperInvariant(), u.TimeZoneId, u.DefaultAddress, u.DefaultPostalCode);
}

public class ChatService
{
    private readonly IAppDbContext _db;
    private readonly IClock _clock;
    public ChatService(IAppDbContext db, IClock clock) { _db = db; _clock = clock; }

    public const int IdleMinutes = 30;

    public async Task<(ChatSession Session, bool IdleExpired)> GetOrCreateSessionAsync(Guid userId, Guid? sessionId, CancellationToken ct)
    {
        ChatSession? s = null;
        if (sessionId != null) s = await _db.ChatSessions.FirstOrDefaultAsync(x => x.Id == sessionId && x.UserId == userId && !x.IsClosed, ct);
        if (s == null) { s = new ChatSession { UserId = userId }; _db.ChatSessions.Add(s); await _db.SaveChangesAsync(ct); return (s, false); }
        var expired = _clock.UtcNow - s.LastActiveUtc > TimeSpan.FromMinutes(IdleMinutes);
        return (s, expired);
    }

    public async Task AddAsync(ChatSession s, Guid userId, ChatRole role, string content, string? uiJson, CancellationToken ct)
    {
        _db.ChatMessages.Add(new ChatMessage { ChatSessionId = s.Id, UserId = userId, Role = role, Content = PiiRedactor.Redact(content), UiJson = uiJson });
        s.LastActiveUtc = _clock.UtcNow;
        s.Title ??= role == ChatRole.User ? PiiRedactor.Redact(content.Length > 60 ? content[..60] : content) : null;
        await _db.SaveChangesAsync(ct);
    }

    public async Task<IReadOnlyList<ChatMessage>> RecentAsync(Guid userId, Guid sessionId, int take, CancellationToken ct) =>
        (await _db.ChatMessages.AsNoTracking().Where(m => m.ChatSessionId == sessionId && m.UserId == userId)
            .OrderByDescending(m => m.CreatedAtUtc).Take(take).ToListAsync(ct)).AsEnumerable().Reverse().ToList();

    public async Task<IReadOnlyList<(Guid Id, string Title, DateTime LastActiveUtc)>> ListSessionsAsync(Guid userId, CancellationToken ct) =>
        (await _db.ChatSessions.AsNoTracking().Where(s => s.UserId == userId && !s.IsClosed).OrderByDescending(s => s.LastActiveUtc).Take(20).ToListAsync(ct))
        .Select(s => (s.Id, s.Title ?? "New chat", s.LastActiveUtc)).ToList();

    public async Task<bool> CloseAsync(Guid userId, Guid sessionId, CancellationToken ct)
    {
        var s = await _db.ChatSessions.FirstOrDefaultAsync(x => x.Id == sessionId && x.UserId == userId, ct);
        if (s == null) return false;
        s.IsClosed = true; await _db.SaveChangesAsync(ct); return true;
    }
}

public class SupportService
{
    private readonly IAppDbContext _db;
    public SupportService(IAppDbContext db) => _db = db;

    public async Task<SupportTicketDto> CreateAsync(Guid userId, string? sessionId, string reason, CancellationToken ct)
    {
        var t = new SupportTicket { Reference = Refs.New("SUP"), UserId = userId, SessionId = sessionId, Reason = PiiRedactor.Redact(reason.Length > 500 ? reason[..500] : reason) };
        _db.SupportTickets.Add(t);
        _db.AuditLogs.Add(new AuditLog { UserId = userId, Action = "SUPPORT_ESCALATED", EntityType = "SupportTicket", EntityId = t.Id.ToString(), Source = "Agent", Detail = t.Reference });
        await _db.SaveChangesAsync(ct);
        return new SupportTicketDto(t.Reference, t.Status.ToString().ToUpperInvariant());
    }
}
