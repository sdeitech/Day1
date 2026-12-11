using BookingAgent.Core.Domain;
using Microsoft.EntityFrameworkCore;

namespace BookingAgent.Infrastructure.Persistence;

/// <summary>
/// Development-only demo catalog so the app has something to search. Real deployments load doctors and
/// products from their own systems; this is never run in Production (see Program.cs).
/// </summary>
public static class DbSeeder
{
    public static async Task SeedDemoDataAsync(AppDbContext db, CancellationToken ct = default)
    {
        if (!await db.Doctors.AnyAsync(ct))
        {
            db.Doctors.AddRange(
                new Doctor { Name = "Dr. Amina Rahman", Specialty = "Cardiology", Clinic = "City Heart Clinic", Fee = 120m },
                new Doctor { Name = "Dr. Omar Haddad", Specialty = "Cardiology", Clinic = "Northside Medical Center", Fee = 95m },
                new Doctor { Name = "Dr. Lena Fischer", Specialty = "Dermatology", Clinic = "City Heart Clinic", Fee = 80m },
                new Doctor { Name = "Dr. Samir Patel", Specialty = "General Practice", Clinic = "Northside Medical Center", Fee = 60m });
        }

        if (!await db.Bouquets.AnyAsync(ct))
        {
            db.Bouquets.AddRange(
                new Bouquet { Name = "Classic Red Roses (12)", Description = "A dozen long-stem red roses", Price = 45m, InStock = true },
                new Bouquet { Name = "Sunshine Tulips (15)", Description = "Mixed yellow and orange tulips", Price = 32m, InStock = true },
                new Bouquet { Name = "Lily & Rose Luxe", Description = "White lilies with pink roses, vase included", Price = 68m, InStock = true },
                new Bouquet { Name = "Peony Pink Dream (10)", Description = "Seasonal peonies", Price = 55m, InStock = false });
        }

        await db.SaveChangesAsync(ct);
        await EnsureDoctorAccountsAsync(db, ct);
    }

    /// <summary>
    /// A larger FICTIONAL catalog for exploring the app (doctors, clinics in a few areas, bouquets). Names are invented
    /// and do not refer to real clinics. Adds only what is missing, matched by name, so it is safe to run on every start
    /// and on a database that already holds bookings. Development only.
    /// </summary>
    public static async Task SeedExtendedDemoDataAsync(AppDbContext db, CancellationToken ct = default)
    {
        var doctorNames = (await db.Doctors.Select(d => d.Name).ToListAsync(ct)).ToHashSet(StringComparer.OrdinalIgnoreCase);
        db.Doctors.AddRange(ExtendedDoctors.Where(d => !doctorNames.Contains(d.Name)));

        var bouquetNames = (await db.Bouquets.Select(b => b.Name).ToListAsync(ct)).ToHashSet(StringComparer.OrdinalIgnoreCase);
        db.Bouquets.AddRange(ExtendedBouquets.Where(b => !bouquetNames.Contains(b.Name)));

        await db.SaveChangesAsync(ct);
        await EnsureDoctorAccountsAsync(db, ct);
    }

    /// <summary>
    /// Development sign-in accounts for the demo doctors ("dev-doctor-{id}"), so each demo doctor can open the schedule
    /// screen. Adds only the missing ones. Real deployments link real identities to doctors instead.
    /// </summary>
    private static async Task EnsureDoctorAccountsAsync(AppDbContext db, CancellationToken ct)
    {
        var linked = (await db.DoctorAccounts.Select(a => a.DoctorId).ToListAsync(ct)).ToHashSet();
        var missing = await db.Doctors.Where(d => !linked.Contains(d.Id)).Select(d => d.Id).ToListAsync(ct);
        db.DoctorAccounts.AddRange(missing.Select(id => new DoctorAccount { DoctorId = id, UserId = $"dev-doctor-{id}" }));
        await db.SaveChangesAsync(ct);
    }

    private static IEnumerable<Doctor> ExtendedDoctors =>
    [
        new() { Name = "Dr. Anita Deshmukh", Specialty = "General Practice", Clinic = "Lake Road Care Clinic, Hingaghat", Fee = 25m },
        new() { Name = "Dr. Rajesh Kulkarni", Specialty = "Pediatrics", Clinic = "Lake Road Care Clinic, Hingaghat", Fee = 30m },
        new() { Name = "Dr. Meera Joshi", Specialty = "Dermatology", Clinic = "Hingaghat Skin & Wellness Centre, Hingaghat", Fee = 40m },
        new() { Name = "Dr. Sanjay Bhosale", Specialty = "Orthopedics", Clinic = "Hingaghat Community Hospital, Hingaghat", Fee = 55m },
        new() { Name = "Dr. Pooja Wankhede", Specialty = "Gynecology", Clinic = "Hingaghat Community Hospital, Hingaghat", Fee = 45m },
        new() { Name = "Dr. Vikram Thakre", Specialty = "Dentistry", Clinic = "Smile Care Dental, Hingaghat", Fee = 20m },
        new() { Name = "Dr. Kavita Raut", Specialty = "Cardiology", Clinic = "Wardha Heart Institute, Wardha", Fee = 90m },
        new() { Name = "Dr. Arun Pande", Specialty = "Neurology", Clinic = "Wardha Heart Institute, Wardha", Fee = 100m },
        new() { Name = "Dr. Shweta Gawande", Specialty = "ENT", Clinic = "Civil Line Clinic, Wardha", Fee = 35m },
        new() { Name = "Dr. Nitin Chaudhari", Specialty = "Ophthalmology", Clinic = "Civil Line Clinic, Wardha", Fee = 40m },
        new() { Name = "Dr. Farah Sheikh", Specialty = "Dermatology", Clinic = "Dharampeth Skin Institute, Nagpur", Fee = 75m },
        new() { Name = "Dr. Rohan Mehta", Specialty = "Orthopedics", Clinic = "Nagpur Bone & Joint Centre, Nagpur", Fee = 85m },
        new() { Name = "Dr. Ishita Banerjee", Specialty = "Pediatrics", Clinic = "Sitabuldi Children's Clinic, Nagpur", Fee = 50m },
        new() { Name = "Dr. Harish Naidu", Specialty = "Psychiatry", Clinic = "Mind Care Clinic, Nagpur", Fee = 70m },
    ];

    private static IEnumerable<Bouquet> ExtendedBouquets =>
    [
        new() { Name = "Pink Carnation Bunch (12)", Description = "Soft pink carnations", Price = 28m, InStock = true },
        new() { Name = "Sunflower Smile (8)", Description = "Bright sunflowers with greens", Price = 30m, InStock = true },
        new() { Name = "White Orchid Elegance", Description = "Two-stem white orchid in a pot", Price = 75m, InStock = true },
        new() { Name = "Gerbera Rainbow (15)", Description = "Mixed colour gerberas", Price = 35m, InStock = true },
        new() { Name = "Jasmine Garland", Description = "Fresh jasmine flower garland", Price = 12m, InStock = true },
        new() { Name = "Red Roses & Chocolates", Description = "Eighteen red roses with a box of chocolates", Price = 90m, InStock = true },
        new() { Name = "Birthday Mixed Bouquet", Description = "Roses, lilies and daisies with a birthday card", Price = 58m, InStock = true },
        new() { Name = "Purple Iris Bundle (10)", Description = "Seasonal purple irises", Price = 40m, InStock = false },
    ];
}
