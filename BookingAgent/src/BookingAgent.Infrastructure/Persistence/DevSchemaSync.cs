using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;

namespace BookingAgent.Infrastructure.Persistence;

/// <summary>
/// DEVELOPMENT ONLY. EnsureCreated builds the schema only for a brand-new database, so a demo database created before a
/// new table existed would be missing it. This adds any missing tables and indexes (CREATE ... IF NOT EXISTS) and never
/// alters or drops anything, so existing demo data is kept. It cannot add a column to an existing table: for that, and
/// for every real environment, use EF Core migrations.
/// </summary>
public static partial class DevSchemaSync
{
    public static async Task AddMissingObjectsAsync(AppDbContext db, CancellationToken ct = default)
    {
        var statements = StatementEnd().Split(db.Database.GenerateCreateScript())
            .Select(s => s.Trim())
            .Where(s => s.Length > 0)
            .Select(MakeIdempotent);

        await db.Database.OpenConnectionAsync(ct);
        try
        {
            var connection = db.Database.GetDbConnection();
            foreach (var sql in statements)
            {
                await using var command = connection.CreateCommand();
                command.CommandText = sql;
                await command.ExecuteNonQueryAsync(ct);
            }
        }
        finally
        {
            await db.Database.CloseConnectionAsync();
        }
    }

    private static string MakeIdempotent(string sql)
    {
        sql = CreateTable().Replace(sql, "CREATE TABLE IF NOT EXISTS ");
        return CreateIndex().Replace(sql, m => $"CREATE {m.Groups[1].Value}INDEX IF NOT EXISTS ");
    }

    [GeneratedRegex(@";\s*(\r?\n|$)")]
    private static partial Regex StatementEnd();

    [GeneratedRegex(@"^CREATE TABLE ")]
    private static partial Regex CreateTable();

    [GeneratedRegex(@"^CREATE (UNIQUE )?INDEX ")]
    private static partial Regex CreateIndex();
}
