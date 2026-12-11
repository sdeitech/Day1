using System.Data;
using System.Text.Json;
using System.Text.RegularExpressions;
using HotelAgent.Api.Models;
using Npgsql;

namespace HotelAgent.Api.Data;

public sealed class HotelDatabaseService
{
    private readonly string _connectionString;
    private readonly ILogger<HotelDatabaseService> _logger;
    private bool _initialized;
    private readonly SemaphoreSlim _initLock = new(1, 1);

    public HotelDatabaseService(IConfiguration configuration, ILogger<HotelDatabaseService> logger)
    {
        _connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection is missing.");
        _logger = logger;
    }

    public async Task<(bool Ok, string Message)> CheckHealthAsync(CancellationToken ct = default)
    {
        try
        {
            await EnsureInitializedAsync(ct);
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync(ct);
            await using var cmd = new NpgsqlCommand("SELECT COUNT(*) FROM hotels;", conn);
            var hotelCount = Convert.ToInt32(await cmd.ExecuteScalarAsync(ct));
            return (true, $"Connected to PostgreSQL ({hotelCount} hotels loaded).");
        }
        catch (Exception ex)
        {
            return (false, $"PostgreSQL connection failed: {ex.Message}");
        }
    }

    public async Task EnsureInitializedAsync(CancellationToken ct = default)
    {
        if (_initialized) return;

        await _initLock.WaitAsync(ct);
        try
        {
            if (_initialized) return;

            await EnsureDatabaseExistsAsync(ct);

            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync(ct);

            const string ddlAndSeed = """
                CREATE TABLE IF NOT EXISTS hotels (
                    id SERIAL PRIMARY KEY,
                    name VARCHAR(150) NOT NULL,
                    city VARCHAR(100) NOT NULL,
                    location VARCHAR(150) NOT NULL,
                    address TEXT NOT NULL,
                    rating NUMERIC(2,1) DEFAULT 4.2,
                    created_at TIMESTAMPTZ DEFAULT NOW()
                );

                CREATE TABLE IF NOT EXISTS room_categories (
                    id SERIAL PRIMARY KEY,
                    hotel_id INTEGER NOT NULL REFERENCES hotels(id) ON DELETE CASCADE,
                    category_name VARCHAR(80) NOT NULL,
                    total_rooms INTEGER NOT NULL CHECK (total_rooms >= 0),
                    available_rooms INTEGER NOT NULL CHECK (available_rooms >= 0 AND available_rooms <= total_rooms),
                    price_per_night NUMERIC(10,2) NOT NULL CHECK (price_per_night >= 0),
                    amenities TEXT NOT NULL DEFAULT '',
                    UNIQUE (hotel_id, category_name)
                );

                CREATE TABLE IF NOT EXISTS bookings (
                    id SERIAL PRIMARY KEY,
                    booking_code VARCHAR(20) NOT NULL UNIQUE,
                    hotel_id INTEGER NOT NULL REFERENCES hotels(id) ON DELETE CASCADE,
                    room_category_id INTEGER NOT NULL REFERENCES room_categories(id) ON DELETE CASCADE,
                    guest_name VARCHAR(150) NOT NULL,
                    rooms_booked INTEGER NOT NULL DEFAULT 1 CHECK (rooms_booked > 0),
                    check_in_date DATE NOT NULL DEFAULT CURRENT_DATE,
                    check_out_date DATE NOT NULL DEFAULT (CURRENT_DATE + 1),
                    status VARCHAR(30) NOT NULL DEFAULT 'CONFIRMED',
                    created_at TIMESTAMPTZ DEFAULT NOW()
                );

                INSERT INTO hotels (name, city, location, address, rating)
                SELECT * FROM (VALUES
                    ('Grand Plaza Delhi', 'Delhi', 'Connaught Place', '14 Sansad Marg, Connaught Place, New Delhi', 4.6),
                    ('Aerocity Stay', 'Delhi', 'Aerocity', 'Plot 7, Hospitality District, Aerocity, New Delhi', 4.4),
                    ('Marine Drive Suites', 'Mumbai', 'Marine Drive', '88 Netaji Subhash Chandra Road, Mumbai', 4.7),
                    ('Bandra Bay Inn', 'Mumbai', 'Bandra West', '22 Carter Road, Bandra West, Mumbai', 4.3),
                    ('Coastal Pearl Resort', 'Goa', 'Calangute', 'Calangute Beach Road, North Goa', 4.5),
                    ('Pink City Heritage', 'Jaipur', 'MI Road', '102 Mirza Ismail Road, Jaipur', 4.4)
                ) AS v(name, city, location, address, rating)
                WHERE NOT EXISTS (SELECT 1 FROM hotels LIMIT 1);

                INSERT INTO room_categories (hotel_id, category_name, total_rooms, available_rooms, price_per_night, amenities)
                SELECT h.id, r.category_name, r.total_rooms, r.available_rooms, r.price_per_night, r.amenities
                FROM hotels h
                JOIN (VALUES
                    ('Grand Plaza Delhi', 'Standard', 10, 4, 3500.00, 'Wi-Fi, AC, TV, Breakfast'),
                    ('Grand Plaza Delhi', 'Deluxe', 6, 0, 5500.00, 'Wi-Fi, AC, City View, Breakfast, Mini Bar'),
                    ('Grand Plaza Delhi', 'Master Bedroom', 4, 3, 7800.00, 'Wi-Fi, AC, King Bed, Lounge Area, Breakfast'),
                    ('Grand Plaza Delhi', 'Suite', 2, 1, 11500.00, 'Wi-Fi, AC, Living Room, Jacuzzi, All Meals'),

                    ('Aerocity Stay', 'Standard', 12, 6, 4000.00, 'Wi-Fi, AC, Airport Shuttle'),
                    ('Aerocity Stay', 'Deluxe', 8, 2, 6200.00, 'Wi-Fi, AC, Soundproof Windows, Breakfast'),
                    ('Aerocity Stay', 'Master Bedroom', 4, 2, 8500.00, 'Wi-Fi, AC, King Bed, Workspace, Breakfast'),

                    ('Marine Drive Suites', 'Standard', 8, 2, 4800.00, 'Wi-Fi, AC, Breakfast'),
                    ('Marine Drive Suites', 'Deluxe', 6, 3, 7200.00, 'Wi-Fi, AC, Partial Sea View, Breakfast'),
                    ('Marine Drive Suites', 'Master Bedroom', 4, 2, 9800.00, 'Wi-Fi, AC, Full Sea View, King Bed, Balcony'),

                    ('Bandra Bay Inn', 'Standard', 10, 5, 4200.00, 'Wi-Fi, AC, Breakfast'),
                    ('Bandra Bay Inn', 'Deluxe', 5, 0, 6500.00, 'Wi-Fi, AC, Balcony, Breakfast'),
                    ('Bandra Bay Inn', 'Master Bedroom', 3, 2, 8900.00, 'Wi-Fi, AC, King Bed, Terrace Access'),

                    ('Coastal Pearl Resort', 'Standard', 10, 5, 3800.00, 'Wi-Fi, AC, Pool Access'),
                    ('Coastal Pearl Resort', 'Deluxe', 6, 0, 5900.00, 'Wi-Fi, AC, Pool View, Breakfast'),
                    ('Coastal Pearl Resort', 'Master Bedroom', 5, 4, 8200.00, 'Wi-Fi, AC, Ocean Balcony, King Bed, Breakfast'),

                    ('Pink City Heritage', 'Standard', 8, 3, 3200.00, 'Wi-Fi, AC, Courtyard View'),
                    ('Pink City Heritage', 'Deluxe', 5, 2, 5100.00, 'Wi-Fi, AC, Heritage Decor, Breakfast'),
                    ('Pink City Heritage', 'Master Bedroom', 3, 2, 7400.00, 'Wi-Fi, AC, Royal Suite Decor, King Bed')
                ) AS r(hotel_name, category_name, total_rooms, available_rooms, price_per_night, amenities)
                ON h.name = r.hotel_name
                WHERE NOT EXISTS (SELECT 1 FROM room_categories LIMIT 1);
                """;

            await using var cmd = new NpgsqlCommand(ddlAndSeed, conn);
            await cmd.ExecuteNonQueryAsync(ct);

            _initialized = true;
            _logger.LogInformation("PostgreSQL hotel database initialized and verified.");
        }
        finally
        {
            _initLock.Release();
        }
    }

    private async Task EnsureDatabaseExistsAsync(CancellationToken ct)
    {
        var builder = new NpgsqlConnectionStringBuilder(_connectionString);
        var targetDb = builder.Database;
        if (string.IsNullOrWhiteSpace(targetDb) || targetDb.Equals("postgres", StringComparison.OrdinalIgnoreCase))
            return;

        try
        {
            await using var testConn = new NpgsqlConnection(_connectionString);
            await testConn.OpenAsync(ct);
        }
        catch (PostgresException pgEx) when (pgEx.SqlState == "3D000") // invalid_catalog_name (database does not exist)
        {
            var adminBuilder = new NpgsqlConnectionStringBuilder(_connectionString)
            {
                Database = "postgres"
            };
            await using var adminConn = new NpgsqlConnection(adminBuilder.ConnectionString);
            await adminConn.OpenAsync(ct);

            if (!Regex.IsMatch(targetDb, "^[a-zA-Z0-9_]+$"))
                throw new InvalidOperationException("Database name must contain only alphanumeric characters and underscores.");

            await using var createCmd = new NpgsqlCommand($"CREATE DATABASE \"{targetDb}\";", adminConn);
            await createCmd.ExecuteNonQueryAsync(ct);
            _logger.LogInformation("Created PostgreSQL database {DatabaseName}.", targetDb);
        }
    }

    public async Task<string> GetDatabaseSchemaAsync(CancellationToken ct = default)
    {
        await EnsureInitializedAsync(ct);
        await using var conn = new NpgsqlConnection(_connectionString);
        await conn.OpenAsync(ct);

        const string sql = """
            SELECT
                c.table_name,
                c.column_name,
                c.data_type,
                c.is_nullable
            FROM information_schema.columns c
            WHERE c.table_schema = 'public'
            ORDER BY c.table_name, c.ordinal_position;
            """;

        await using var cmd = new NpgsqlCommand(sql, conn);
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        var rows = new List<Dictionary<string, object?>>();
        while (await reader.ReadAsync(ct))
        {
            rows.Add(new Dictionary<string, object?>
            {
                ["table"] = reader.GetString(0),
                ["column"] = reader.GetString(1),
                ["type"] = reader.GetString(2),
                ["nullable"] = reader.GetString(3)
            });
        }
        return JsonSerializer.Serialize(new { tables = rows });
    }

    public async Task<string> ExecuteReadQueryAsync(string sql, CancellationToken ct = default)
    {
        await EnsureInitializedAsync(ct);

        var trimmed = sql.Trim().TrimEnd(';').Trim();
        if (string.IsNullOrWhiteSpace(trimmed))
            return JsonSerializer.Serialize(new { error = "Empty SQL query." });

        if (!Regex.IsMatch(trimmed, @"^(SELECT|WITH)\b", RegexOptions.IgnoreCase))
            return JsonSerializer.Serialize(new { error = "Only read-only SELECT or WITH queries are allowed in run_read_query." });

        if (trimmed.Contains(';'))
            return JsonSerializer.Serialize(new { error = "Multiple SQL statements are not allowed." });

        await using var conn = new NpgsqlConnection(_connectionString);
        await conn.OpenAsync(ct);
        await using var tx = await conn.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        await using (var roCmd = new NpgsqlCommand("SET TRANSACTION READ ONLY;", conn, tx))
        {
            await roCmd.ExecuteNonQueryAsync(ct);
        }

        await using var cmd = new NpgsqlCommand(trimmed, conn, tx);
        await using var reader = await cmd.ExecuteReaderAsync(ct);

        var rows = new List<Dictionary<string, object?>>();
        const int maxRows = 100;
        while (await reader.ReadAsync(ct) && rows.Count < maxRows)
        {
            var row = new Dictionary<string, object?>();
            for (var i = 0; i < reader.FieldCount; i++)
            {
                row[reader.GetName(i)] = reader.IsDBNull(i) ? null : reader.GetValue(i);
            }
            rows.Add(row);
        }

        return JsonSerializer.Serialize(new { rowCount = rows.Count, rows });
    }

    public async Task<List<HotelDto>> SearchHotelsAsync(string? locationOrQuery = null, CancellationToken ct = default)
    {
        await EnsureInitializedAsync(ct);
        await using var conn = new NpgsqlConnection(_connectionString);
        await conn.OpenAsync(ct);

        var filter = string.IsNullOrWhiteSpace(locationOrQuery) ? null : $"%{locationOrQuery.Trim()}%";

        const string sql = """
            SELECT
                h.id, h.name, h.city, h.location, h.address, h.rating,
                rc.id, rc.category_name, rc.total_rooms, rc.available_rooms, rc.price_per_night, rc.amenities
            FROM hotels h
            LEFT JOIN room_categories rc ON rc.hotel_id = h.id
            WHERE (@filter IS NULL
                OR h.city ILIKE @filter
                OR h.location ILIKE @filter
                OR h.name ILIKE @filter
                OR h.address ILIKE @filter)
            ORDER BY h.city, h.id, rc.price_per_night;
            """;

        await using var cmd = new NpgsqlCommand(sql, conn);
        var param = cmd.Parameters.Add("@filter", NpgsqlTypes.NpgsqlDbType.Text);
        param.Value = (object?)filter ?? DBNull.Value;

        var hotels = new Dictionary<int, HotelDto>();
        await using var reader = await cmd.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            var hotelId = reader.GetInt32(0);
            if (!hotels.TryGetValue(hotelId, out var hotel))
            {
                hotel = new HotelDto
                {
                    Id = hotelId,
                    Name = reader.GetString(1),
                    City = reader.GetString(2),
                    Location = reader.GetString(3),
                    Address = reader.GetString(4),
                    Rating = reader.GetDecimal(5)
                };
                hotels[hotelId] = hotel;
            }

            if (!reader.IsDBNull(6))
            {
                hotel.Categories.Add(new RoomCategoryDto
                {
                    Id = reader.GetInt32(6),
                    HotelId = hotelId,
                    CategoryName = reader.GetString(7),
                    TotalRooms = reader.GetInt32(8),
                    AvailableRooms = reader.GetInt32(9),
                    PricePerNight = reader.GetDecimal(10),
                    Amenities = reader.GetString(11)
                });
            }
        }

        return hotels.Values.ToList();
    }

    public async Task<List<string>> GetDistinctLocationsAsync(CancellationToken ct = default)
    {
        await EnsureInitializedAsync(ct);
        await using var conn = new NpgsqlConnection(_connectionString);
        await conn.OpenAsync(ct);

        const string sql = "SELECT DISTINCT city || ' (' || location || ')' FROM hotels ORDER BY 1;";
        await using var cmd = new NpgsqlCommand(sql, conn);
        await using var reader = await cmd.ExecuteReaderAsync(ct);

        var list = new List<string>();
        while (await reader.ReadAsync(ct))
        {
            list.Add(reader.GetString(0));
        }
        return list;
    }

    public async Task<string> CheckRoomAvailabilityJsonAsync(string hotelOrLocation, string? categoryName = null, CancellationToken ct = default)
    {
        var hotels = await SearchHotelsAsync(hotelOrLocation, ct);
        if (hotels.Count == 0)
        {
            var allCities = await GetDistinctLocationsAsync(ct);
            return JsonSerializer.Serialize(new
            {
                found = false,
                message = $"No hotels found matching '{hotelOrLocation}'.",
                availableLocations = allCities
            });
        }

        var results = hotels.Select(h =>
        {
            RoomCategoryDto? requested = null;
            if (!string.IsNullOrWhiteSpace(categoryName))
            {
                requested = h.Categories.FirstOrDefault(c =>
                    c.CategoryName.Equals(categoryName.Trim(), StringComparison.OrdinalIgnoreCase) ||
                    c.CategoryName.Contains(categoryName.Trim(), StringComparison.OrdinalIgnoreCase));
            }

            var availableAlternatives = h.Categories
                .Where(c => c.AvailableRooms > 0 && (requested == null || c.Id != requested.Id))
                .Select(c => new
                {
                    c.CategoryName,
                    c.AvailableRooms,
                    c.PricePerNight,
                    c.Amenities
                })
                .ToList();

            return new
            {
                hotelId = h.Id,
                hotelName = h.Name,
                city = h.City,
                location = h.Location,
                requestedCategory = requested == null
                    ? null
                    : new
                    {
                        requested.CategoryName,
                        requested.AvailableRooms,
                        requested.TotalRooms,
                        requested.PricePerNight,
                        requested.Amenities,
                        isAvailable = requested.AvailableRooms > 0
                    },
                allCategories = h.Categories.Select(c => new
                {
                    c.CategoryName,
                    c.AvailableRooms,
                    c.TotalRooms,
                    c.PricePerNight
                }),
                availableAlternatives
            };
        });

        return JsonSerializer.Serialize(new { found = true, hotels = results });
    }

    public async Task<(bool Success, string Message, BookingSummary? Summary)> BookRoomAsync(
        int hotelId,
        string categoryName,
        string guestName,
        int roomsCount = 1,
        string? checkInDate = null,
        string? checkOutDate = null,
        CancellationToken ct = default)
    {
        await EnsureInitializedAsync(ct);

        if (string.IsNullOrWhiteSpace(guestName))
            return (false, "Guest name is required to complete a booking.", null);

        if (roomsCount <= 0)
            return (false, "Rooms count must be at least 1.", null);

        var checkIn = DateOnly.TryParse(checkInDate, out var parsedIn)
            ? parsedIn
            : DateOnly.FromDateTime(DateTime.Today);
        var checkOut = DateOnly.TryParse(checkOutDate, out var parsedOut) && parsedOut > checkIn
            ? parsedOut
            : checkIn.AddDays(1);

        await using var conn = new NpgsqlConnection(_connectionString);
        await conn.OpenAsync(ct);
        await using var tx = await conn.BeginTransactionAsync(ct);

        const string selectSql = """
            SELECT rc.id, rc.category_name, rc.available_rooms, rc.price_per_night, h.name, h.city
            FROM room_categories rc
            JOIN hotels h ON h.id = rc.hotel_id
            WHERE rc.hotel_id = @hotelId
              AND LOWER(rc.category_name) = LOWER(@categoryName)
            FOR UPDATE OF rc;
            """;

        int categoryId;
        string actualCategoryName;
        int availableRooms;
        decimal pricePerNight;
        string hotelName;
        string city;

        await using (var selectCmd = new NpgsqlCommand(selectSql, conn, tx))
        {
            selectCmd.Parameters.AddWithValue("@hotelId", hotelId);
            selectCmd.Parameters.AddWithValue("@categoryName", categoryName.Trim());

            await using var reader = await selectCmd.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                return (false, $"Room category '{categoryName}' was not found for hotel ID {hotelId}.", null);
            }

            categoryId = reader.GetInt32(0);
            actualCategoryName = reader.GetString(1);
            availableRooms = reader.GetInt32(2);
            pricePerNight = reader.GetDecimal(3);
            hotelName = reader.GetString(4);
            city = reader.GetString(5);
        }

        if (availableRooms < roomsCount)
        {
            await tx.RollbackAsync(ct);
            return (false,
                $"{actualCategoryName} at {hotelName} is currently unavailable ({availableRooms} rooms available, requested {roomsCount}).",
                null);
        }

        const string updateSql = """
            UPDATE room_categories
            SET available_rooms = available_rooms - @roomsCount
            WHERE id = @categoryId;
            """;

        await using (var updateCmd = new NpgsqlCommand(updateSql, conn, tx))
        {
            updateCmd.Parameters.AddWithValue("@roomsCount", roomsCount);
            updateCmd.Parameters.AddWithValue("@categoryId", categoryId);
            await updateCmd.ExecuteNonQueryAsync(ct);
        }

        var bookingCode = $"BK-{Random.Shared.Next(100000, 999999)}";
        const string insertSql = """
            INSERT INTO bookings (booking_code, hotel_id, room_category_id, guest_name, rooms_booked, check_in_date, check_out_date, status)
            VALUES (@bookingCode, @hotelId, @categoryId, @guestName, @roomsCount, @checkIn, @checkOut, 'CONFIRMED');
            """;

        await using (var insertCmd = new NpgsqlCommand(insertSql, conn, tx))
        {
            insertCmd.Parameters.AddWithValue("@bookingCode", bookingCode);
            insertCmd.Parameters.AddWithValue("@hotelId", hotelId);
            insertCmd.Parameters.AddWithValue("@categoryId", categoryId);
            insertCmd.Parameters.AddWithValue("@guestName", guestName.Trim());
            insertCmd.Parameters.AddWithValue("@roomsCount", roomsCount);
            insertCmd.Parameters.AddWithValue("@checkIn", checkIn);
            insertCmd.Parameters.AddWithValue("@checkOut", checkOut);
            await insertCmd.ExecuteNonQueryAsync(ct);
        }

        await tx.CommitAsync(ct);

        var summary = new BookingSummary(
            bookingCode,
            hotelName,
            city,
            actualCategoryName,
            guestName.Trim(),
            roomsCount,
            pricePerNight,
            "CONFIRMED");

        return (true, $"Booked {roomsCount} {actualCategoryName} room(s) at {hotelName} ({city}) under {guestName.Trim()}. Booking Code: {bookingCode}.", summary);
    }

    public async Task<string> GetBookingsJsonAsync(string? guestName = null, CancellationToken ct = default)
    {
        await EnsureInitializedAsync(ct);
        await using var conn = new NpgsqlConnection(_connectionString);
        await conn.OpenAsync(ct);

        var filter = string.IsNullOrWhiteSpace(guestName) ? null : $"%{guestName.Trim()}%";
        const string sql = """
            SELECT
                b.booking_code,
                b.guest_name,
                h.name AS hotel_name,
                h.city,
                rc.category_name,
                b.rooms_booked,
                rc.price_per_night,
                b.check_in_date,
                b.check_out_date,
                b.status,
                b.created_at
            FROM bookings b
            JOIN hotels h ON h.id = b.hotel_id
            JOIN room_categories rc ON rc.id = b.room_category_id
            WHERE (@filter IS NULL OR b.guest_name ILIKE @filter OR b.booking_code ILIKE @filter)
            ORDER BY b.created_at DESC
            LIMIT 25;
            """;

        await using var cmd = new NpgsqlCommand(sql, conn);
        var param = cmd.Parameters.Add("@filter", NpgsqlTypes.NpgsqlDbType.Text);
        param.Value = (object?)filter ?? DBNull.Value;

        await using var reader = await cmd.ExecuteReaderAsync(ct);
        var rows = new List<Dictionary<string, object?>>();
        while (await reader.ReadAsync(ct))
        {
            rows.Add(new Dictionary<string, object?>
            {
                ["bookingCode"] = reader.GetString(0),
                ["guestName"] = reader.GetString(1),
                ["hotelName"] = reader.GetString(2),
                ["city"] = reader.GetString(3),
                ["categoryName"] = reader.GetString(4),
                ["roomsBooked"] = reader.GetInt32(5),
                ["pricePerNight"] = reader.GetDecimal(6),
                ["checkInDate"] = reader.GetDateTime(7).ToString("yyyy-MM-dd"),
                ["checkOutDate"] = reader.GetDateTime(8).ToString("yyyy-MM-dd"),
                ["status"] = reader.GetString(9)
            });
        }

        return JsonSerializer.Serialize(new { bookings = rows });
    }

    public async Task<(bool Success, string Message)> CancelBookingAsync(string bookingCode, CancellationToken ct = default)
    {
        await EnsureInitializedAsync(ct);
        await using var conn = new NpgsqlConnection(_connectionString);
        await conn.OpenAsync(ct);
        await using var tx = await conn.BeginTransactionAsync(ct);

        const string findSql = """
            SELECT id, room_category_id, rooms_booked, status
            FROM bookings
            WHERE UPPER(booking_code) = UPPER(@code)
            FOR UPDATE;
            """;

        int bookingId;
        int roomCategoryId;
        int roomsBooked;
        string status;

        await using (var findCmd = new NpgsqlCommand(findSql, conn, tx))
        {
            findCmd.Parameters.AddWithValue("@code", bookingCode.Trim());
            await using var reader = await findCmd.ExecuteReaderAsync(ct);
            if (!await reader.ReadAsync(ct))
            {
                return (false, $"Booking '{bookingCode}' was not found.");
            }
            bookingId = reader.GetInt32(0);
            roomCategoryId = reader.GetInt32(1);
            roomsBooked = reader.GetInt32(2);
            status = reader.GetString(3);
        }

        if (status.Equals("CANCELLED", StringComparison.OrdinalIgnoreCase))
        {
            await tx.RollbackAsync(ct);
            return (false, $"Booking '{bookingCode}' is already cancelled.");
        }

        await using (var updateBooking = new NpgsqlCommand("UPDATE bookings SET status = 'CANCELLED' WHERE id = @id;", conn, tx))
        {
            updateBooking.Parameters.AddWithValue("@id", bookingId);
            await updateBooking.ExecuteNonQueryAsync(ct);
        }

        await using (var restoreRoom = new NpgsqlCommand(
            "UPDATE room_categories SET available_rooms = LEAST(total_rooms, available_rooms + @rooms) WHERE id = @catId;",
            conn, tx))
        {
            restoreRoom.Parameters.AddWithValue("@rooms", roomsBooked);
            restoreRoom.Parameters.AddWithValue("@catId", roomCategoryId);
            await restoreRoom.ExecuteNonQueryAsync(ct);
        }

        await tx.CommitAsync(ct);
        return (true, $"Booking '{bookingCode}' has been cancelled and {roomsBooked} room(s) were released back to inventory.");
    }
}
