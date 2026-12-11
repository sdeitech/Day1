using BookingAgent.Core.Domain;
using BookingAgent.Core.Repositories;
using BookingAgent.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace BookingAgent.Tests;

public class DemoDataTests
{
    [Fact]
    public async Task Extended_seed_adds_missing_doctors_and_bouquets_without_touching_existing_rows()
    {
        using var host = new TestHost();
        using var scope = host.NewScope();
        var db = scope.Db;

        var originalDoctors = await db.Doctors.AsNoTracking().OrderBy(d => d.Id).ToListAsync();
        db.Appointments.Add(new Appointment
        {
            BookingReference = "APT-KEEP0001",
            UserId = "dev-someone",
            DoctorId = originalDoctors[0].Id,
            StartTime = new DateTime(2026, 12, 21, 9, 0, 0),
            Reason = "kept",
        });
        await db.SaveChangesAsync();

        await DbSeeder.SeedExtendedDemoDataAsync(db);

        Assert.True(await db.Doctors.CountAsync() > originalDoctors.Count);
        Assert.True(await db.Bouquets.CountAsync() > 4);
        // Existing doctors keep their ids, so existing bookings stay valid.
        foreach (var d in originalDoctors)
            Assert.Equal(d.Name, (await db.Doctors.FindAsync(d.Id))!.Name);
        Assert.Equal(1, await db.Appointments.CountAsync(a => a.BookingReference == "APT-KEEP0001"));
    }

    [Fact]
    public async Task Extended_seed_is_idempotent()
    {
        using var host = new TestHost();
        using var scope = host.NewScope();
        var db = scope.Db;

        await DbSeeder.SeedExtendedDemoDataAsync(db);
        var doctors = await db.Doctors.CountAsync();
        var bouquets = await db.Bouquets.CountAsync();

        await DbSeeder.SeedExtendedDemoDataAsync(db);

        Assert.Equal(doctors, await db.Doctors.CountAsync());
        Assert.Equal(bouquets, await db.Bouquets.CountAsync());
        Assert.Equal(doctors, await db.Doctors.Select(d => d.Name).Distinct().CountAsync());
    }

    [Fact]
    public async Task Extended_catalog_has_valid_fees_prices_and_fits_in_one_search_page()
    {
        using var host = new TestHost();
        using var scope = host.NewScope();
        await DbSeeder.SeedExtendedDemoDataAsync(scope.Db);

        Assert.All(await scope.Db.Doctors.ToListAsync(), d =>
        {
            Assert.True(d.Fee > 0);
            Assert.False(string.IsNullOrWhiteSpace(d.Specialty));
            Assert.False(string.IsNullOrWhiteSpace(d.Clinic));
        });
        Assert.All(await scope.Db.Bouquets.ToListAsync(), b => Assert.True(b.Price > 0));
        Assert.InRange(await scope.Db.Doctors.CountAsync(), 1, 20); // the search returns at most 20 doctors
    }

    [Fact]
    public async Task Doctor_search_by_name_also_matches_clinic_and_area()
    {
        using var host = new TestHost();
        using var scope = host.NewScope();
        await DbSeeder.SeedExtendedDemoDataAsync(scope.Db);
        var doctors = scope.Get<IDoctorRepository>();

        var inArea = await doctors.SearchAsync(null, "Hingaghat", default);
        Assert.NotEmpty(inArea);
        Assert.All(inArea, d => Assert.Contains("Hingaghat", d.Clinic));

        var byDoctor = await doctors.SearchAsync(null, "Rahman", default);
        Assert.Contains(byDoctor, d => d.Name == "Dr. Amina Rahman");

        var combined = await doctors.SearchAsync("dermatology", "Hingaghat", default);
        Assert.NotEmpty(combined);
        Assert.All(combined, d => Assert.Equal("Dermatology", d.Specialty));
        Assert.All(combined, d => Assert.Contains("Hingaghat", d.Clinic));
    }

    [Fact]
    public async Task Doctor_search_treats_wildcards_in_the_name_as_literal_text()
    {
        using var host = new TestHost();
        using var scope = host.NewScope();
        await DbSeeder.SeedExtendedDemoDataAsync(scope.Db);

        Assert.Empty(await scope.Get<IDoctorRepository>().SearchAsync(null, "%", default));
        Assert.Empty(await scope.Get<IDoctorRepository>().SearchAsync(null, "_", default));
    }
}
