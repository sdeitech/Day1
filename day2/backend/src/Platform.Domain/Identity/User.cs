using Platform.Shared.Primitives;

namespace Platform.Domain.Identity;

public sealed class User : ConcurrencyEntity
{
    private readonly List<UserRole> _roles = new();

    private User()
    {
    }

    public User(string email, string displayName, string passwordHash)
    {
        Email = Guard.NotBlank(email, nameof(email)).ToLowerInvariant();
        DisplayName = Guard.NotBlank(displayName, nameof(displayName));
        PasswordHash = Guard.NotBlank(passwordHash, nameof(passwordHash));
        IsActive = true;
    }

    public string Email { get; private set; } = string.Empty;
    public string DisplayName { get; private set; } = string.Empty;
    public string PasswordHash { get; private set; } = string.Empty;
    public bool IsActive { get; private set; }
    public DateTime? LastLoginAtUtc { get; private set; }
    public ICollection<UserRole> Roles => _roles;

    public void SetPassword(string passwordHash) => PasswordHash = Guard.NotBlank(passwordHash, nameof(passwordHash));

    public void RecordLogin(DateTime utcNow) => LastLoginAtUtc = utcNow;

    public void Deactivate() => IsActive = false;

    public void Activate() => IsActive = true;

    public void AssignRole(Role role)
    {
        if (_roles.Any(r => r.RoleId == role.Id))
        {
            return;
        }

        _roles.Add(new UserRole(Id, role.Id));
    }
}

public sealed class Role : Entity
{
    private Role()
    {
    }

    public Role(string name, string description)
    {
        Name = Guard.NotBlank(name, nameof(name));
        Description = description;
    }

    public string Name { get; private set; } = string.Empty;
    public string Description { get; private set; } = string.Empty;
    public ICollection<UserRole> Users { get; private set; } = new List<UserRole>();
}

public sealed class UserRole
{
    private UserRole()
    {
    }

    public UserRole(Guid userId, Guid roleId)
    {
        UserId = userId;
        RoleId = roleId;
    }

    public Guid UserId { get; private set; }
    public Guid RoleId { get; private set; }
    public User User { get; private set; } = null!;
    public Role Role { get; private set; } = null!;
}

public static class RoleNames
{
    public const string Administrator = "Administrator";
    public const string Doctor = "Doctor";
    public const string LogisticsOperator = "LogisticsOperator";
    public const string ReadOnly = "ReadOnly";

    public static readonly string[] All = { Administrator, Doctor, LogisticsOperator, ReadOnly };
}
