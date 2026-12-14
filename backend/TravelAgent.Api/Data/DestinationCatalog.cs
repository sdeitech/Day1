using TravelAgent.Api.Models;

namespace TravelAgent.Api.Data;

/// <summary>
/// Static seed data. Climate numbers are approximate monthly averages (Jan..Dec) used when the
/// trip is too far out for a live forecast. Replace / extend with a database later.
/// </summary>
public static class DestinationCatalog
{
    public static readonly IReadOnlyList<Origin> Origins =
    [
        new("DEL", "New Delhi", 28.556, 77.100),
        new("BOM", "Mumbai", 19.089, 72.868),
        new("BLR", "Bengaluru", 13.199, 77.706),
        new("MAA", "Chennai", 12.994, 80.170),
        new("CCU", "Kolkata", 22.654, 88.447),
        new("HYD", "Hyderabad", 17.240, 78.429),
        new("AMD", "Ahmedabad", 23.077, 72.634),
        new("PNQ", "Pune", 18.582, 73.919),
    ];

    public static readonly IReadOnlyList<Destination> Destinations =
    [
        // ---------------- India ----------------
        new("GOI", "Goa", "India", true, 15.38, 73.83, ["beach", "nightlife"],
            [32, 32, 32, 33, 33, 30, 29, 29, 30, 32, 33, 33],
            [20, 21, 23, 25, 27, 25, 24, 24, 24, 24, 23, 21],
            [0, 0, 0, 0, 3, 22, 27, 24, 14, 5, 2, 0],
            2500, 1.2, "Beaches, shacks, Portuguese heritage and nightlife."),

        new("IXL", "Leh, Ladakh", "India", true, 34.15, 77.58, ["mountains", "adventure", "snow"],
            [-3, 0, 6, 12, 16, 21, 25, 24, 20, 13, 6, 0],
            [-14, -12, -6, -1, 3, 7, 11, 10, 6, -1, -7, -11],
            [2, 2, 2, 1, 1, 1, 2, 2, 1, 0, 0, 1],
            2200, 0.9, "High-altitude desert, monasteries, Pangong lake and epic road trips."),

        new("KUU", "Manali", "India", true, 32.24, 77.19, ["mountains", "snow", "adventure"],
            [9, 11, 15, 20, 24, 26, 25, 24, 23, 20, 15, 11],
            [-2, 0, 3, 7, 10, 13, 16, 16, 12, 7, 3, 0],
            [5, 6, 7, 5, 5, 7, 15, 15, 7, 2, 2, 3],
            1800, 0.8, "Himalayan hill station: snow at Solang/Rohtang, cafes in Old Manali."),

        new("SXR", "Srinagar & Gulmarg", "India", true, 34.08, 74.80, ["mountains", "snow", "nature"],
            [6, 9, 15, 20, 25, 29, 31, 30, 28, 23, 16, 9],
            [-2, -1, 3, 7, 11, 15, 18, 18, 12, 5, 0, -2],
            [6, 7, 9, 9, 8, 5, 6, 6, 3, 2, 2, 4],
            2000, 0.9, "Houseboats on Dal Lake and skiing in Gulmarg."),

        new("JAI", "Jaipur", "India", true, 26.91, 75.79, ["heritage", "city"],
            [22, 26, 32, 37, 41, 39, 34, 32, 33, 33, 29, 24],
            [8, 11, 16, 22, 26, 28, 26, 25, 24, 19, 13, 9],
            [1, 1, 1, 1, 2, 5, 12, 11, 6, 1, 0, 0],
            2000, 0.9, "The Pink City: forts, palaces and bazaars."),

        new("UDR", "Udaipur", "India", true, 24.58, 73.71, ["heritage"],
            [24, 28, 33, 37, 39, 36, 31, 29, 31, 33, 30, 26],
            [9, 12, 17, 22, 26, 26, 25, 24, 23, 19, 14, 10],
            [0, 0, 0, 0, 1, 4, 10, 10, 4, 1, 0, 0],
            2000, 1.0, "City of lakes with romantic palace hotels."),

        new("COK", "Kochi & Kerala", "India", true, 9.93, 76.27, ["beach", "nature"],
            [32, 33, 33, 33, 32, 29, 29, 29, 30, 30, 31, 32],
            [23, 24, 25, 26, 26, 24, 24, 24, 24, 24, 24, 23],
            [1, 1, 3, 8, 13, 24, 22, 17, 14, 15, 8, 3],
            2000, 0.95, "Backwaters, tea hills of Munnar and Arabian Sea beaches."),

        new("IXZ", "Andaman Islands", "India", true, 11.62, 92.73, ["beach", "nature", "adventure"],
            [30, 31, 32, 33, 32, 30, 30, 30, 30, 30, 30, 30],
            [23, 23, 24, 25, 26, 25, 25, 25, 24, 24, 24, 24],
            [4, 2, 2, 4, 15, 21, 21, 21, 20, 17, 13, 7],
            2800, 1.2, "Turquoise water, Havelock's Radhanagar beach and scuba diving."),

        new("DED", "Rishikesh", "India", true, 30.09, 78.27, ["adventure", "nature", "spiritual"],
            [19, 22, 27, 33, 36, 35, 31, 30, 30, 28, 25, 21],
            [6, 8, 12, 17, 20, 23, 23, 23, 21, 15, 10, 6],
            [3, 4, 3, 2, 4, 10, 21, 21, 10, 2, 1, 1],
            1500, 0.75, "Yoga capital: river rafting, Ganga aarti and cafes."),

        new("IXB", "Darjeeling", "India", true, 27.04, 88.26, ["mountains", "nature"],
            [9, 11, 15, 18, 19, 20, 20, 20, 20, 18, 15, 11],
            [2, 3, 7, 10, 12, 14, 15, 15, 14, 11, 7, 4],
            [1, 2, 4, 8, 15, 23, 27, 26, 20, 6, 1, 1],
            1800, 0.85, "Tea gardens, toy train and Kanchenjunga sunrise (fly to Bagdogra)."),

        new("VNS", "Varanasi", "India", true, 25.32, 83.01, ["heritage", "spiritual"],
            [22, 26, 32, 38, 40, 38, 33, 32, 32, 31, 28, 24],
            [9, 12, 17, 22, 27, 28, 26, 26, 25, 20, 14, 10],
            [1, 1, 1, 1, 2, 6, 14, 14, 10, 2, 0, 1],
            1500, 0.75, "Ancient ghats, boat rides at dawn and street food."),

        // ---------------- International ----------------
        new("DXB", "Dubai", "UAE", false, 25.20, 55.27, ["city", "beach", "nightlife"],
            [24, 25, 29, 33, 38, 40, 41, 41, 39, 35, 30, 26],
            [15, 16, 18, 22, 26, 28, 31, 31, 28, 24, 20, 17],
            [2, 2, 2, 1, 0, 0, 0, 0, 0, 0, 1, 2],
            6000, 1.8, "Skyscrapers, desert safaris, beaches and shopping."),

        new("BKK", "Bangkok", "Thailand", false, 13.76, 100.50, ["city", "nightlife"],
            [32, 33, 34, 35, 34, 33, 33, 32, 32, 32, 32, 31],
            [22, 24, 26, 27, 27, 26, 26, 26, 25, 25, 24, 21],
            [2, 3, 4, 7, 17, 18, 19, 21, 21, 15, 5, 1],
            3500, 1.0, "Temples, street food, rooftop bars and markets."),

        new("HKT", "Phuket", "Thailand", false, 7.88, 98.39, ["beach", "nightlife"],
            [32, 33, 33, 33, 32, 31, 31, 31, 30, 31, 31, 31],
            [23, 24, 24, 25, 25, 25, 25, 25, 24, 24, 24, 23],
            [3, 2, 4, 9, 19, 18, 18, 18, 22, 19, 12, 5],
            3800, 1.2, "Island hopping to Phi Phi, beaches and nightlife."),

        new("DPS", "Bali", "Indonesia", false, -8.69, 115.17, ["beach", "nature"],
            [31, 31, 31, 32, 31, 30, 30, 30, 31, 32, 32, 31],
            [24, 24, 24, 24, 24, 23, 23, 23, 23, 24, 24, 24],
            [19, 17, 15, 9, 7, 6, 4, 3, 4, 7, 11, 16],
            3500, 1.1, "Rice terraces, temples, surf beaches and villas."),

        new("DAD", "Da Nang & Hoi An", "Vietnam", false, 16.05, 108.20, ["beach", "heritage"],
            [25, 26, 29, 31, 33, 34, 34, 34, 32, 29, 27, 25],
            [19, 20, 22, 24, 25, 26, 26, 26, 24, 23, 22, 20],
            [9, 4, 3, 3, 6, 6, 6, 8, 14, 19, 17, 14],
            3000, 0.9, "Long beaches, Ba Na Hills and the lantern-lit old town of Hoi An."),

        new("SIN", "Singapore", "Singapore", false, 1.35, 103.82, ["city"],
            [30, 31, 32, 32, 32, 31, 31, 31, 31, 31, 31, 30],
            [23, 24, 24, 25, 25, 25, 25, 25, 25, 25, 24, 24],
            [14, 10, 14, 15, 14, 13, 13, 14, 14, 16, 19, 19],
            7000, 2.0, "Gardens by the Bay, Sentosa and hawker food."),

        new("MLE", "Maldives", "Maldives", false, 4.18, 73.51, ["beach"],
            [30, 31, 31, 32, 31, 31, 30, 30, 30, 30, 30, 30],
            [26, 26, 27, 27, 27, 26, 26, 26, 26, 26, 26, 26],
            [6, 3, 5, 9, 15, 13, 12, 13, 15, 15, 13, 12],
            7000, 3.5, "Overwater villas, lagoons and snorkelling."),

        new("CMB", "Sri Lanka", "Sri Lanka", false, 6.93, 79.86, ["beach", "heritage", "nature"],
            [31, 31, 32, 32, 31, 30, 30, 30, 30, 30, 30, 30],
            [22, 23, 24, 25, 26, 26, 25, 25, 25, 24, 23, 23],
            [6, 5, 8, 14, 17, 16, 11, 11, 14, 18, 15, 9],
            3000, 1.0, "Colombo, Galle fort, tea country and south-coast beaches."),

        new("KTM", "Kathmandu", "Nepal", false, 27.72, 85.32, ["mountains", "heritage", "adventure"],
            [19, 21, 25, 28, 29, 29, 28, 28, 28, 26, 23, 20],
            [2, 4, 8, 11, 16, 19, 20, 20, 18, 13, 7, 3],
            [1, 3, 4, 8, 15, 23, 27, 26, 18, 5, 1, 1],
            2500, 0.8, "Durbar squares, stupas and gateway to Himalayan treks."),

        new("ALA", "Almaty", "Kazakhstan", false, 43.24, 76.89, ["mountains", "snow", "city"],
            [0, 1, 8, 17, 22, 27, 30, 29, 24, 16, 7, 1],
            [-10, -9, -2, 5, 10, 15, 17, 16, 10, 3, -4, -8],
            [5, 6, 8, 11, 12, 9, 7, 5, 4, 6, 7, 6],
            4500, 1.2, "Snowy Shymbulak ski resort, Big Almaty Lake and a visa-free hop."),

        new("IST", "Istanbul", "Türkiye", false, 41.01, 28.98, ["city", "heritage"],
            [9, 10, 12, 17, 22, 27, 29, 29, 25, 20, 15, 11],
            [4, 4, 5, 9, 13, 18, 20, 21, 17, 13, 9, 6],
            [12, 10, 9, 7, 5, 3, 2, 2, 5, 7, 9, 12],
            6000, 1.5, "Hagia Sophia, Bosphorus cruises and bazaars."),

        new("NRT", "Tokyo", "Japan", false, 35.68, 139.69, ["city", "heritage", "nightlife"],
            [10, 10, 14, 19, 23, 26, 30, 31, 27, 22, 17, 12],
            [1, 2, 5, 10, 15, 19, 23, 24, 21, 15, 9, 4],
            [5, 6, 10, 10, 11, 13, 11, 8, 12, 9, 7, 5],
            9000, 2.2, "Neon city, temples, food and day trips to Mt Fuji."),

        new("ZRH", "Switzerland", "Switzerland", false, 47.37, 8.54, ["mountains", "snow", "city"],
            [3, 5, 10, 14, 19, 22, 24, 24, 19, 14, 8, 4],
            [-2, -2, 1, 4, 8, 12, 14, 13, 10, 6, 2, -1],
            [10, 9, 11, 11, 13, 12, 12, 12, 9, 9, 10, 11],
            12000, 3.0, "Alps, scenic trains, lakes and Jungfraujoch snow."),

        new("CDG", "Paris", "France", false, 48.86, 2.35, ["city", "heritage"],
            [7, 9, 13, 16, 20, 23, 25, 25, 21, 16, 11, 8],
            [3, 3, 5, 7, 11, 14, 16, 16, 13, 10, 6, 4],
            [10, 9, 10, 9, 9, 8, 7, 7, 8, 10, 10, 11],
            10000, 2.8, "Eiffel Tower, the Louvre, cafes and day trips to Versailles."),
    ];

    public static Destination? FindDestination(string codeOrCity)
    {
        if (string.IsNullOrWhiteSpace(codeOrCity)) return null;
        var q = codeOrCity.Trim();
        return Destinations.FirstOrDefault(d => d.Code.Equals(q, StringComparison.OrdinalIgnoreCase))
            ?? Destinations.FirstOrDefault(d => d.City.Contains(q, StringComparison.OrdinalIgnoreCase)
                                             || q.Contains(d.City, StringComparison.OrdinalIgnoreCase)
                                             || d.Country.Equals(q, StringComparison.OrdinalIgnoreCase));
    }

    public static Origin? FindOrigin(string codeOrCity)
    {
        if (string.IsNullOrWhiteSpace(codeOrCity)) return null;
        var q = codeOrCity.Trim();
        return Origins.FirstOrDefault(o => o.Code.Equals(q, StringComparison.OrdinalIgnoreCase)
                                        || o.City.Contains(q, StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>Any known airport (origin or destination) as (code, city, lat, lon).</summary>
    public static (string Code, string City, double Lat, double Lon)? FindAirport(string codeOrCity)
    {
        var o = FindOrigin(codeOrCity);
        if (o is not null) return (o.Code, o.City, o.Latitude, o.Longitude);
        var d = FindDestination(codeOrCity);
        if (d is not null) return (d.Code, d.City, d.Latitude, d.Longitude);
        return null;
    }
}
