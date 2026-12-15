using BCrypt.Net;
using Platform.Application.Abstractions.Security;

namespace Platform.Infrastructure.Security;

/// <summary>BCrypt password hashing. The work factor is kept at the library default (11).</summary>
public sealed class BCryptPasswordHasher : IPasswordHasher
{
    public string Hash(string password) => BCrypt.Net.BCrypt.HashPassword(password, workFactor: 12);

    public bool Verify(string password, string hash)
    {
        try
        {
            return BCrypt.Net.BCrypt.Verify(password, hash);
        }
        catch (SaltParseException)
        {
            return false;
        }
    }
}
