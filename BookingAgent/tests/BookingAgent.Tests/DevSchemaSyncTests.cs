using BookingAgent.Core.Domain;
using BookingAgent.Infrastructure.Persistence;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace BookingAgent.Tests;

public class DevSchemaSyncTests
{
    private static readonly string[] NewTables = ["WorkingBlocks", "DoctorTimeOff", "DoctorSchedules", "DoctorAccounts"];

    private static AppDbContext NewContext(SqliteConnection connection)
        => new(new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options);

    private static async Task<HashSet<string>> TablesAsync(SqliteConnection c)
    {
        await using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT name FROM sqlite_master WHERE type = 'table'";
        await using var r = await cmd.ExecuteReaderAsync();
        var names = new HashSet<string>();
        while (await r.ReadAsync()) names.Add(r.GetString(0));
        return names;
    }

    [Fact]
    public async Task Adds_tables_an_older_demo_database_is_missing_and_keeps_its_data()
    {
        using var connection = new SqliteConnection("Data Source=:memory:");
        connection.Open();
        await using (var db = NewContext(connection))
        {
            await db.Database.EnsureCreatedAsync();
            await DbSeeder.SeedDemoDataAsync(db);
            // Simulate a database created before the doctor tables existed.
            await db.Database.ExecuteSqlRawAsync("DROP TABLE IF EXISTS \"WorkingBlocks\"");
            await db.Database.ExecuteSqlRawAsync("DROP TABLE IF EXISTS \"DoctorTimeOff\"");
            await db.Database.ExecuteSqlRawAsync("DROP TABLE IF EXISTS \"DoctorSchedules\"");
            await db.Database.ExecuteSqlRawAsync("DROP TABLE IF EXISTS \"DoctorAccounts\"");
        }
        Assert.DoesNotContain("DoctorAccounts", await TablesAsync(connection));

        await using (var db = NewContext(connection))
        {
            await DevSchemaSync.AddMissingObjectsAsync(db);
            await DbSeeder.SeedDemoDataAsync(db); // recreates the doctor accounts
        }

        var tables = await TablesAsync(connection);
        foreach (var t in NewTables) Assert.Contains(t, tables);
        await using var verify = NewContext(connection);
        Assert.Equal(4, await verify.Doctors.CountAsync());                 // existing rows untouched
        Assert.Equal(4, await verify.DoctorAccounts.CountAsync());          // accounts re-created for each doctor
    }

    [Fact]
    public async Task Running_it_again_on_an_up_to_date_database_changes_nothing_and_does_not_fail()
    {
        using var connection = new SqliteConnection("Data Source=:memory:");
        connection.Open();
        await using var db = NewContext(connection);
        await db.Database.EnsureCreatedAsync();
        await DbSeeder.SeedDemoDataAsync(db);
        db.Appointments.Add(new Appointment
        {
            BookingReference = "APT-KEEPME01", UserId = "u", DoctorId = 1, Reason = "kept",
            StartTime = new DateTime(2026, 12, 21, 9, 0, 0),
        });
        await db.SaveChangesAsync();

        await DevSchemaSync.AddMissingObjectsAsync(db);
        await DevSchemaSync.AddMissingObjectsAsync(db);

        Assert.Equal(1, await db.Appointments.CountAsync());
        Assert.Equal(4, await db.Doctors.CountAsync());
    }

    [Fact]
    public async Task The_unique_indexes_that_protect_ownership_exist_after_a_sync()
    {
        using var connection = new SqliteConnection("Data Source=:memory:");
        connection.Open();
        await using var db = NewContext(connection);
        await db.Database.EnsureCreatedAsync();
        await DbSeeder.SeedDemoDataAsync(db);

        // One account per doctor and per user: a second account for doctor 1 must be rejected.
        db.DoctorAccounts.Add(new DoctorAccount { DoctorId = 1, UserId = "second-account" });
        await Assert.ThrowsAsync<BookingAgent.Core.Common.DuplicateRecordException>(() => db.SaveChangesAsync());
    }
}

public class DoctorAccountSeedingTests
{
    [Fact]
    public async Task Every_demo_doctor_gets_exactly_one_development_account_and_reseeding_adds_no_duplicates()
    {
        using var host = new TestHost();
        using var s = host.NewScope();

        await DbSeeder.SeedExtendedDemoDataAsync(s.Db);
        await DbSeeder.SeedExtendedDemoDataAsync(s.Db);
        await DbSeeder.SeedDemoDataAsync(s.Db);

        var doctors = await s.Db.Doctors.CountAsync();
        var accounts = await s.Db.DoctorAccounts.ToListAsync();
        Assert.Equal(doctors, accounts.Count);
        Assert.Equal(doctors, accounts.Select(a => a.UserId).Distinct().Count());
        Assert.All(accounts, a => Assert.Equal($"dev-doctor-{a.DoctorId}", a.UserId));
    }
}
