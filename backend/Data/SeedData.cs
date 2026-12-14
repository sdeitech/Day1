using System.Text.Json;
using Backend.Models;
using Microsoft.EntityFrameworkCore;

namespace Backend.Data;

public static class SeedData
{
    static readonly (string Doctor, string Department)[] Doctors =
    {
        ("Dr. Sarah Lee", "General Medicine"),
        ("Dr. Raj Patel", "Cardiology"),
        ("Dr. Emily Chen", "Dentistry"),
    };

    static readonly int[] Hours = { 9, 10, 11, 12, 14, 15, 16, 17 };

    public static void Initialize(AppDbContext db)
    {
        db.Database.EnsureCreated();

        if (!db.BusinessDomains.Any())
        {
            var clinic = new BusinessDomain
            {
                Name = "City Care Clinic",
                Category = "Clinic",
                SystemInstructions =
                    "You are the virtual receptionist of City Care Clinic. Be warm, calm and professional. " +
                    "Departments: General Medicine (Dr. Sarah Lee), Cardiology (Dr. Raj Patel), Dentistry (Dr. Emily Chen). " +
                    "Appointments are 1 hour, Monday-Saturday. Always check real availability with the slots tool before promising a time. " +
                    "Never give medical advice or diagnoses; if the patient describes an emergency (chest pain, difficulty breathing, severe bleeding) tell them to call emergency services immediately. " +
                    "The scheduledDateTime for CreateBooking is PreferredDate + PreferredTime.",
                RequiredFieldsJson = Fields(
                    ("PatientName", "Patient name", "Full name of the patient"),
                    ("DoctorOrDepartment", "Doctor / department", "A doctor or department: General Medicine, Cardiology or Dentistry"),
                    ("PreferredDate", "Preferred date", "Appointment date, yyyy-MM-dd"),
                    ("PreferredTime", "Preferred time", "Appointment time, HH:mm (24h)"),
                    ("SymptomsOrReason", "Symptoms / reason", "Short reason for the visit")),
                QuickPromptsJson = JsonSerializer.Serialize(new[]
                {
                    "Book a dental checkup tomorrow at 10 AM",
                    "I need to see a cardiologist on Friday",
                    "What slots are available tomorrow?",
                    "Cancel booking BK-1001",
                }),
            };

            var florist = new BusinessDomain
            {
                Name = "Bloom & Petal Florist",
                Category = "Florist",
                SystemInstructions =
                    "You are the friendly assistant of Bloom & Petal Florist. Be cheerful and helpful. " +
                    "Only offer bouquets that exist in the catalog (use the catalog tool) and quote the price. " +
                    "We deliver Monday-Saturday between 9:00 and 18:00; same-day delivery is not available. " +
                    "BouquetType must be the exact catalog name. The scheduledDateTime for CreateBooking is DeliveryDate at 10:00. " +
                    "Gently suggest adding a heartfelt card message.",
                RequiredFieldsJson = Fields(
                    ("CustomerName", "Customer name", "Name of the person placing the order"),
                    ("BouquetType", "Bouquet", "Exact catalog bouquet name"),
                    ("DeliveryAddress", "Delivery address", "Full delivery address"),
                    ("DeliveryDate", "Delivery date", "Delivery date, yyyy-MM-dd"),
                    ("CardMessage", "Card message", "Text for the gift card (may be 'none')")),
                QuickPromptsJson = JsonSerializer.Serialize(new[]
                {
                    "Order red roses for delivery on Friday",
                    "What bouquets do you have?",
                    "I'd like sunflowers delivered next Monday",
                    "Cancel booking BK-1002",
                }),
            };

            db.BusinessDomains.AddRange(clinic, florist);
            db.SaveChanges();

            db.CatalogItems.AddRange(
                Item(florist.Id, "Roses", "Classic Red Roses (12 stems)", "Twelve long-stem red roses, wrapped in kraft paper.", 49, "red roses,roses,rose,red rose"),
                Item(florist.Id, "Tulips", "Pink Tulip Bouquet", "Fifteen fresh pink tulips with greenery.", 39, "tulips,tulip,pink tulip"),
                Item(florist.Id, "Sunflowers", "Sunflower Sunshine", "Bright bunch of eight sunflowers.", 35, "sunflowers,sunflower"),
                Item(florist.Id, "Lilies", "White Lily Elegance", "Fragrant white oriental lilies, hand-tied.", 55, "lilies,lily,white lily,white lilies"),
                Item(florist.Id, "Orchids", "Orchid Luxe", "Potted purple phalaenopsis orchid in a ceramic pot.", 75, "orchid,orchids"),
                Item(florist.Id, "Mixed", "Mixed Seasonal Bouquet", "Chef's-choice seasonal blooms.", 45, "mixed,seasonal,mix,assorted"),
                Item(florist.Id, "Roses", "Rose & Lily Deluxe", "Premium arrangement of roses and lilies in a glass vase.", 89, "rose and lily,roses and lilies,deluxe"));
            db.SaveChanges();
        }

        // Top up appointment slots so the next 10 days are always bookable.
        var clinicId = db.BusinessDomains.Where(d => d.Category == "Clinic").Select(d => (int?)d.Id).FirstOrDefault();
        if (clinicId is int cid)
        {
            var today = DateTime.Today;
            var existingDays = db.AppointmentSlots.Where(s => s.DomainId == cid && s.Start >= today)
                .Select(s => s.Start.Date).Distinct().ToHashSet();
            for (var i = 0; i <= 10; i++)
            {
                var day = today.AddDays(i);
                if (day.DayOfWeek == DayOfWeek.Sunday || existingDays.Contains(day)) continue;
                foreach (var (doc, dept) in Doctors)
                    foreach (var h in Hours)
                        db.AppointmentSlots.Add(new AppointmentSlot
                        {
                            DomainId = cid, Doctor = doc, Department = dept, Start = day.AddHours(h),
                            // a few pre-booked slots make availability checks realistic
                            IsBooked = i == 1 && dept == "Dentistry" && h == 11
                        });
            }
            db.SaveChanges();
        }
    }

    static string Fields(params (string Key, string Label, string Description)[] f) =>
        JsonSerializer.Serialize(f.Select(x => new { key = x.Key, label = x.Label, description = x.Description }));

    static CatalogItem Item(int domainId, string cat, string name, string desc, decimal price, string kw) =>
        new() { DomainId = domainId, Category = cat, Name = name, Description = desc, Price = price, Keywords = kw };
}
