using OrderBookingAgent.Domain.Entities;
using OrderBookingAgent.Domain.Enums;
using OrderBookingAgent.Domain.ValueObjects;

namespace OrderBookingAgent.Infrastructure.Persistence;

/// <summary>Sample catalog (prices in the configured currency, INR by default) and sample customers.</summary>
public static class SeedData
{
    public static IReadOnlyList<Product> Products(string currency) =>
    [
        new(1, "LAP-DEL-001", "Dell Inspiron 15 Laptop", "15.6\" FHD, Intel Core i5 13th Gen, 16GB RAM, 512GB SSD, Windows 11", "Laptops", 58990m, currency, 25, ProductStatus.Active),
        new(2, "LAP-HP-002", "HP Pavilion 14 Laptop", "14\" FHD, AMD Ryzen 7, 16GB RAM, 1TB SSD, backlit keyboard", "Laptops", 64500m, currency, 15, ProductStatus.Active),
        new(3, "LAP-LEN-003", "Lenovo ThinkPad E14 Laptop", "14\" business laptop, Intel Core i7, 16GB RAM, 512GB SSD, MIL-STD tested", "Laptops", 72990m, currency, 10, ProductStatus.Active),
        new(4, "LAP-APL-004", "Apple MacBook Air M3 13-inch", "Apple M3 chip, 8GB unified memory, 256GB SSD, Liquid Retina display", "Laptops", 114900m, currency, 3, ProductStatus.Active),
        new(5, "LAP-ACR-005", "Acer Aspire 3 Laptop", "15.6\" HD, Intel Core i3, 8GB RAM, 256GB SSD (older model)", "Laptops", 34990m, currency, 5, ProductStatus.Discontinued),
        new(6, "KEY-LOG-001", "Logitech MK270 Wireless Keyboard Combo", "Full-size wireless keyboard with matching mouse, 2.4GHz USB receiver", "Keyboards", 1795m, currency, 120, ProductStatus.Active),
        new(7, "KEY-KCH-002", "Keychron K2 Mechanical Keyboard", "75% layout wireless mechanical keyboard, Gateron Brown switches, RGB backlight", "Keyboards", 8499m, currency, 40, ProductStatus.Active),
        new(8, "ACC-MOU-001", "Logitech M331 Silent Wireless Mouse", "Silent clicks, 2.4GHz wireless, 24-month battery life", "Accessories", 1299m, currency, 200, ProductStatus.Active),
        new(9, "MON-DEL-001", "Dell 24-inch Full HD Monitor P2422H", "23.8\" IPS, 1920x1080, height-adjustable stand, USB hub", "Monitors", 15499m, currency, 30, ProductStatus.Active),
        new(10, "MON-LG-002", "LG 27-inch 4K UHD Monitor 27UL500", "27\" IPS 4K UHD, HDR10, AMD FreeSync", "Monitors", 26999m, currency, 12, ProductStatus.Active),
        new(11, "MON-SAM-003", "Samsung 32-inch Curved Monitor", "32\" VA curved, 1920x1080, 75Hz, eye saver mode", "Monitors", 24990m, currency, 0, ProductStatus.Active),
        new(12, "HDP-SON-001", "Sony WH-1000XM5 Wireless Headphones", "Industry-leading noise cancelling, 30-hour battery, multipoint Bluetooth", "Headphones", 29990m, currency, 18, ProductStatus.Active),
        new(13, "HDP-BOT-002", "boAt Rockerz 450 Bluetooth Headphones", "On-ear wireless headphones, 15-hour playback, padded ear cushions", "Headphones", 1499m, currency, 150, ProductStatus.Active),
        new(14, "HDP-JBL-003", "JBL Tune 510BT Headphones", "Wireless on-ear headphones with JBL Pure Bass sound, 40-hour battery", "Headphones", 3499m, currency, 60, ProductStatus.Active),
        new(15, "TSH-COT-001", "Classic Cotton Crew-Neck T-Shirt Black M", "100% combed cotton, regular fit, size M, black", "Apparel", 499m, currency, 300, ProductStatus.Active),
        new(16, "TSH-POL-002", "Polo T-Shirt Navy L", "Pique cotton polo t-shirt, size L, navy blue", "Apparel", 799m, currency, 180, ProductStatus.Active),
        new(17, "TSH-DRY-003", "Dri-Fit Sports T-Shirt Grey XL", "Moisture-wicking polyester sports t-shirt, size XL, grey", "Apparel", 649m, currency, 90, ProductStatus.Active),
        new(18, "OFF-NOT-001", "A4 Spiral Notebook Pack of 5", "Ruled A4 spiral notebooks, 160 pages each, pack of 5", "Office Supplies", 349m, currency, 500, ProductStatus.Active),
        new(19, "OFF-PEN-002", "Blue Ball Pens Pack of 20", "Smooth-writing 0.7mm blue ball pens, pack of 20", "Office Supplies", 199m, currency, 800, ProductStatus.Active),
        new(20, "OFF-STP-003", "Heavy Duty Stapler", "Metal stapler, staples up to 100 sheets, includes 1000 staples", "Office Supplies", 425m, currency, 75, ProductStatus.Active),
        new(21, "OFF-CHR-004", "Ergonomic Office Chair", "Mesh back, adjustable lumbar support and armrests, tilt lock", "Office Supplies", 12999m, currency, 8, ProductStatus.Active),
        new(22, "OFF-LMP-005", "LED Desk Lamp", "Dimmable LED desk lamp with 3 colour modes and USB charging port", "Office Supplies", 1199m, currency, 0, ProductStatus.Inactive)
    ];

    public static IReadOnlyList<Customer> Customers(DateTime nowUtc) =>
    [
        new(Guid.Parse("8f5f2c0e-1d1a-4c55-9d3f-000000001001"), "CUST-1001", "Priya Sharma", "priya.sharma@example.com", "9876543210",
            new DeliveryAddress("221 MG Road", "Near Trinity Metro", "Bengaluru", "Karnataka", "560001", "India"), nowUtc),
        new(Guid.Parse("8f5f2c0e-1d1a-4c55-9d3f-000000001002"), "CUST-1002", "Rahul Verma", "rahul.verma@example.com", "9123456780",
            new DeliveryAddress("14 Marine Drive", null, "Mumbai", "Maharashtra", "400020", "India"), nowUtc),
        new(Guid.Parse("8f5f2c0e-1d1a-4c55-9d3f-000000001003"), "CUST-1003", "Ananya Iyer", "ananya.iyer@example.com", "9988776655",
            new DeliveryAddress("7 Besant Nagar 2nd Avenue", null, "Chennai", "Tamil Nadu", "600090", "India"), nowUtc)
    ];
}
