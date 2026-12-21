using RagAgent.Models;

namespace RagAgent.Services;

/// <summary>Records every data access attempt (allowed or denied). Healthcare systems need this trail.</summary>
public sealed class AuditLog
{
    private readonly string _path;

    public AuditLog(string path) => _path = path;

    public void Record(AppUser user, string tool, string target, bool allowed)
    {
        var line = $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} | {user.UserId} | {tool} | {target} | {(allowed ? "ALLOWED" : "DENIED")}";
        try { File.AppendAllText(_path, line + Environment.NewLine); }
        catch { /* the demo must keep running even if the log file can't be written */ }
    }
}
