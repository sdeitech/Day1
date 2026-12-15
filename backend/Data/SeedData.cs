using Backend.Models;

namespace Backend.Data;

public static class SeedData
{
    public static void Seed(AppDbContext db)
    {
        if (db.BusinessDomains.Any()) return;

        db.BusinessDomains.AddRange(
            new BusinessDomain
            {
                Name = "City Care Clinic",
                Category = "Clinic",
                SystemInstructions =
                    "You are the friendly front-desk assistant of City Care Clinic, a multi-department medical clinic. " +
                    "You book, change and cancel patient appointments. Never give medical diagnoses or advice; for emergencies tell the patient to call local emergency services. " +
                    "Appointments are 30 minutes long. The clinic is closed on Sundays.",
                RequiredFieldsJson = """
                [
                  {"key":"PatientName","label":"Patient name","type":"name","description":"Full name of the patient"},
                  {"key":"DoctorOrDepartment","label":"Doctor or department","type":"choice","choiceFrom":"providers","description":"Which doctor or department the patient wants to see"},
                  {"key":"PreferredDate","label":"Preferred date","type":"date","description":"Appointment date (yyyy-MM-dd)"},
                  {"key":"PreferredTime","label":"Preferred time","type":"time","description":"Appointment time (HH:mm, 24h) chosen from the available slots"},
                  {"key":"SymptomsOrReason","label":"Symptoms or reason for visit","type":"text","description":"Short reason for the visit"}
                ]
                """,
                CatalogJson = """
                {
                  "times": ["09:00","09:30","10:00","10:30","11:00","11:30","14:00","14:30","15:00","15:30","16:00"],
                  "closedDays": ["Sunday"],
                  "providers": [
                    {"name":"Dr. Priya Sharma","department":"General Medicine"},
                    {"name":"Dr. Alan Brooks","department":"Dentistry"},
                    {"name":"Dr. Mei Chen","department":"Dermatology"},
                    {"name":"Dr. Carlos Ruiz","department":"Pediatrics"}
                  ]
                }
                """,
                QuickPromptsJson = """["Book a dental checkup tomorrow at 10 AM","I need a dermatologist next Monday afternoon","Cancel booking BK-1042"]"""
            },
            new BusinessDomain
            {
                Name = "Bloom & Petal Florist",
                Category = "Florist",
                SystemInstructions =
                    "You are the cheerful order assistant of Bloom & Petal Florist. You take bouquet orders for delivery, and change or cancel them. " +
                    "Quote prices from the catalog only. Deliveries happen Monday to Saturday between 9 AM and 6 PM; no deliveries on Sundays.",
                RequiredFieldsJson = """
                [
                  {"key":"CustomerName","label":"Customer name","type":"name","description":"Name of the person placing the order"},
                  {"key":"BouquetType","label":"Bouquet","type":"choice","choiceFrom":"items","description":"Bouquet chosen from the catalog"},
                  {"key":"DeliveryAddress","label":"Delivery address","type":"text","description":"Full street address for delivery"},
                  {"key":"DeliveryDate","label":"Delivery date","type":"date","description":"Delivery date (yyyy-MM-dd)"},
                  {"key":"CardMessage","label":"Card message","type":"text","description":"Message to print on the gift card (or 'none')"}
                ]
                """,
                CatalogJson = """
                {
                  "currency": "USD",
                  "closedDays": ["Sunday"],
                  "items": [
                    {"name":"Red Roses Bouquet","category":"Roses","price":45.00},
                    {"name":"Pink Peonies Bouquet","category":"Peonies","price":52.00},
                    {"name":"White Lilies Arrangement","category":"Lilies","price":38.00},
                    {"name":"Sunflower Joy Bundle","category":"Sunflowers","price":29.00},
                    {"name":"Mixed Tulips Bouquet","category":"Tulips","price":34.00},
                    {"name":"Orchid Elegance Pot","category":"Orchids","price":55.00}
                  ]
                }
                """,
                QuickPromptsJson = """["Order red roses for delivery on Friday","What bouquets do you have under $40?","Order sunflowers for tomorrow"]"""
            },
            new BusinessDomain
            {
                // Bonus domain: proves new businesses need only data, no code.
                Name = "Glow Hair & Beauty Salon",
                Category = "Salon",
                SystemInstructions =
                    "You are the upbeat booking assistant of Glow Hair & Beauty Salon. You book salon services with our stylists and can reschedule or cancel. " +
                    "Quote prices from the catalog only. The salon is closed on Sundays.",
                RequiredFieldsJson = """
                [
                  {"key":"CustomerName","label":"Customer name","type":"name","description":"Name for the appointment"},
                  {"key":"Service","label":"Service","type":"choice","choiceFrom":"items","description":"Salon service chosen from the catalog"},
                  {"key":"PreferredDate","label":"Preferred date","type":"date","description":"Appointment date (yyyy-MM-dd)"},
                  {"key":"PreferredTime","label":"Preferred time","type":"time","description":"Appointment time (HH:mm, 24h) chosen from the available slots"}
                ]
                """,
                CatalogJson = """
                {
                  "currency": "USD",
                  "closedDays": ["Sunday"],
                  "times": ["10:00","11:00","12:00","13:00","14:00","15:00","16:00","17:00"],
                  "providers": [
                    {"name":"Maya Lopez","department":"Hair"},
                    {"name":"Jordan Kim","department":"Nails"},
                    {"name":"Sofia Rossi","department":"Skin"}
                  ],
                  "items": [
                    {"name":"Haircut & Styling","category":"Hair","price":40.00},
                    {"name":"Hair Coloring","category":"Hair","price":90.00},
                    {"name":"Manicure","category":"Nails","price":30.00},
                    {"name":"Facial Treatment","category":"Skin","price":60.00},
                    {"name":"Beard Trim","category":"Hair","price":20.00}
                  ]
                }
                """,
                QuickPromptsJson = """["Book a haircut on Saturday at 2 PM","How much is a facial?","Book a manicure tomorrow afternoon"]"""
            });
        db.SaveChanges();
    }
}
