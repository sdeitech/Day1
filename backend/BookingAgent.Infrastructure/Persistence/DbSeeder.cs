using BookingAgent.Domain.Entities;
using BookingAgent.Domain.Enums;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace BookingAgent.Infrastructure.Persistence;

/// <summary>Idempotent demo data. Only runs when Seed:Enabled is true (off by default in production).</summary>
public static class DbSeeder
{
    public static async Task SeedAsync(AppDbContext db, string timeZoneId, string? demoPassword, CancellationToken ct = default)
    {
        if (await db.Clinics.AnyAsync(ct)) return;

        var clinic = new Clinic { Name = "Riverside Health Clinic", Address = "120 River St", City = "New York", TimeZoneId = timeZoneId, OpensAt = new(8, 0), ClosesAt = new(18, 0) };
        db.Clinics.Add(clinic);
        var doctors = new[]
        {
            ("Dr. Maya Patel", "DENTAL", 30), ("Dr. Liam Chen", "DENTAL", 30), ("Dr. Sofia Alvarez", "GENERAL", 20),
            ("Dr. Omar Haddad", "CARDIOLOGY", 30), ("Dr. Hannah Weiss", "DERMATOLOGY", 30), ("Dr. Priya Nair", "PEDIATRICS", 20),
        };
        foreach (var (name, spec, mins) in doctors)
        {
            var d = new Doctor { ClinicId = clinic.Id, Name = name, Specialty = spec, SlotMinutes = mins };
            foreach (var day in new[] { DayOfWeek.Monday, DayOfWeek.Tuesday, DayOfWeek.Wednesday, DayOfWeek.Thursday, DayOfWeek.Friday })
            {
                d.Schedules.Add(new DoctorSchedule { DayOfWeek = day, StartTime = new(9, 0), EndTime = new(12, 30) });
                d.Schedules.Add(new DoctorSchedule { DayOfWeek = day, StartTime = new(13, 30), EndTime = new(17, 30) });
            }
            d.Schedules.Add(new DoctorSchedule { DayOfWeek = DayOfWeek.Saturday, StartTime = new(9, 0), EndTime = new(13, 0) });
            db.Doctors.Add(d);
        }

        var bistro = new Restaurant
        {
            Name = "Olive & Fire", Cuisine = "Italian", Address = "45 Market Ave", TimeZoneId = timeZoneId, OpensAt = new(11, 0), ClosesAt = new(22, 30),
            DeliveryPostalPrefixes = "100,101,102", DeliveryFee = 3.99m, MinimumOrder = 15m, TaxRate = 0.08m, DiscountPercent = 10, DiscountThreshold = 60m
        };
        foreach (var (label, cap) in new[] { ("T1", 2), ("T2", 2), ("T3", 4), ("T4", 4), ("T5", 6), ("T6", 8) })
            bistro.Tables.Add(new RestaurantTable { Label = label, Capacity = cap });
        var sushi = new Restaurant
        {
            Name = "Sakura Sushi", Cuisine = "Japanese", Address = "9 Harbor Rd", TimeZoneId = timeZoneId, OpensAt = new(12, 0), ClosesAt = new(23, 0),
            DeliveryPostalPrefixes = "100,112", DeliveryFee = 4.99m, MinimumOrder = 20m, TaxRate = 0.08m, PrepMinutes = 30
        };
        foreach (var (label, cap) in new[] { ("S1", 2), ("S2", 4), ("S3", 4), ("S4", 6) })
            sushi.Tables.Add(new RestaurantTable { Label = label, Capacity = cap });
        db.Restaurants.AddRange(bistro, sushi);

        CatalogItem Food(Restaurant r, string name, string cat, decimal price, params (string, OptionKind, decimal)[] opts)
        {
            var i = new CatalogItem { Kind = CatalogItemKind.Food, RestaurantId = r.Id, Name = name, Category = cat, UnitPrice = price };
            foreach (var (n, k, d) in opts) i.Options.Add(new CatalogItemOption { Name = n, Kind = k, PriceDelta = d });
            return i;
        }
        db.CatalogItems.AddRange(
            Food(bistro, "Margherita Pizza", "Pizza", 12.50m, ("Regular", OptionKind.Variant, 0), ("Large", OptionKind.Variant, 4), ("Extra cheese", OptionKind.AddOn, 1.5m)),
            Food(bistro, "Pepperoni Pizza", "Pizza", 14.00m, ("Regular", OptionKind.Variant, 0), ("Large", OptionKind.Variant, 4), ("Extra cheese", OptionKind.AddOn, 1.5m)),
            Food(bistro, "Spaghetti Carbonara", "Pasta", 15.00m),
            Food(bistro, "Caesar Salad", "Starters", 9.00m, ("Add chicken", OptionKind.AddOn, 3m)),
            Food(bistro, "Tiramisu", "Dessert", 7.50m),
            Food(sushi, "Salmon Nigiri (2 pcs)", "Sushi", 8.00m),
            Food(sushi, "Dragon Roll", "Sushi", 16.50m),
            Food(sushi, "Miso Soup", "Starters", 4.50m),
            Food(sushi, "Chicken Teriyaki Bowl", "Mains", 14.00m, ("Add edamame", OptionKind.AddOn, 2m)));

        CatalogItem Prod(string name, string cat, decimal price, int stock) =>
            new() { Kind = CatalogItemKind.Product, Name = name, Category = cat, UnitPrice = price, StockQuantity = stock, MaxPerOrder = 10 };
        db.CatalogItems.AddRange(
            Prod("Wireless Mouse", "Electronics", 24.99m, 40), Prod("USB-C Cable 2m", "Electronics", 9.99m, 120),
            Prod("Noise Cancelling Headphones", "Electronics", 129.00m, 5), Prod("Yoga Mat", "Fitness", 29.00m, 25),
            Prod("Limited Edition Mug", "Home", 14.00m, 0));

        if (!string.IsNullOrWhiteSpace(demoPassword))
        {
            var hasher = new PasswordHasher<AppUser>();
            AppUser U(string email, string name, UserRole role)
            {
                var u = new AppUser { Email = email, FullName = name, Role = role, TimeZoneId = timeZoneId, Phone = "+1 555 010 0100", DefaultAddress = "200 Park Ave, New York", DefaultPostalCode = "10001" };
                u.PasswordHash = hasher.HashPassword(u, demoPassword);
                return u;
            }
            db.Users.AddRange(U("demo@bookingagent.local", "Demo Customer", UserRole.Customer), U("other@bookingagent.local", "Other Customer", UserRole.Customer),
                U("staff@bookingagent.local", "Staff Member", UserRole.Staff));
        }
        await db.SaveChangesAsync(ct);
    }
}
