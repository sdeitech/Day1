using System.Globalization;
using Microsoft.Data.Sqlite;

namespace BookingApi.Services;

public record ClinicAppointment(
    int Id,
    string PatientName,
    string Date,
    string Time,
    string Reason,
    string Status
);

public record FlowerItem(string Name, double Price, int Stock);

public record FlowerOrder(
    int Id,
    string CustomerName,
    string ItemName,
    int Quantity,
    string DeliveryDate,
    double TotalPrice,
    string Status
);

public class BookingStore
{
    private readonly string _connectionString;

    private static readonly (string Date, string Time)[] SeedClinicSlots =
    {
        ("2026-12-12", "10:00 AM"),
        ("2026-12-12", "02:00 PM"),
        ("2026-12-12", "04:30 PM"),
        ("2026-12-13", "09:30 AM"),
        ("2026-12-13", "11:00 AM"),
    };

    private static readonly (string Name, double Price, int Stock)[] SeedFlowers =
    {
        ("red roses", 25.0, 15),
        ("sunflowers", 18.0, 10),
        ("mixed lilies", 30.0, 8),
    };

    public BookingStore(string dbPath = "booking.db")
    {
        _connectionString = $"Data Source={dbPath}";
        InitDb();
    }

    private SqliteConnection OpenConnection()
    {
        var conn = new SqliteConnection(_connectionString);
        conn.Open();
        return conn;
    }

    private static string? ValidateDate(string dateStr)
    {
        if (DateTime.TryParseExact(
            dateStr.Trim(),
            "yyyy-MM-dd",
            CultureInfo.InvariantCulture,
            DateTimeStyles.None,
            out _))
        {
            return null;
        }
        return $"Invalid date '{dateStr}'. Expected format: YYYY-MM-DD.";
    }

    private void InitDb()
    {
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"
            CREATE TABLE IF NOT EXISTS clinic_slots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                date TEXT NOT NULL,
                time TEXT NOT NULL,
                is_booked INTEGER NOT NULL DEFAULT 0,
                UNIQUE(date, time)
            );

            CREATE TABLE IF NOT EXISTS clinic_appointments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                patient_name TEXT NOT NULL,
                date TEXT NOT NULL,
                time TEXT NOT NULL,
                reason TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'confirmed',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS flowers (
                name TEXT PRIMARY KEY,
                price REAL NOT NULL,
                stock INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS flower_orders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                customer_name TEXT NOT NULL,
                item_name TEXT NOT NULL,
                quantity INTEGER NOT NULL,
                delivery_date TEXT NOT NULL,
                total_price REAL NOT NULL,
                status TEXT NOT NULL DEFAULT 'confirmed',
                created_at TEXT NOT NULL
            );
        ";
        cmd.ExecuteNonQuery();

        using var countSlots = conn.CreateCommand();
        countSlots.CommandText = "SELECT COUNT(*) FROM clinic_slots";
        if (Convert.ToInt64(countSlots.ExecuteScalar()) == 0)
        {
            foreach (var (date, time) in SeedClinicSlots)
            {
                using var ins = conn.CreateCommand();
                ins.CommandText = "INSERT INTO clinic_slots (date, time) VALUES ($d, $t)";
                ins.Parameters.AddWithValue("$d", date);
                ins.Parameters.AddWithValue("$t", time);
                ins.ExecuteNonQuery();
            }
        }

        using var countFlowers = conn.CreateCommand();
        countFlowers.CommandText = "SELECT COUNT(*) FROM flowers";
        if (Convert.ToInt64(countFlowers.ExecuteScalar()) == 0)
        {
            foreach (var (name, price, stock) in SeedFlowers)
            {
                using var ins = conn.CreateCommand();
                ins.CommandText = "INSERT INTO flowers (name, price, stock) VALUES ($n, $p, $s)";
                ins.Parameters.AddWithValue("$n", name);
                ins.Parameters.AddWithValue("$p", price);
                ins.Parameters.AddWithValue("$s", stock);
                ins.ExecuteNonQuery();
            }
        }
    }

    // --- Clinic Methods ---

    public object CheckClinicSlots(string date)
    {
        var err = ValidateDate(date);
        if (err is not null)
            return new { success = false, error = err };

        var cleanDate = date.Trim();
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT time FROM clinic_slots WHERE date = $d AND is_booked = 0 ORDER BY id";
        cmd.Parameters.AddWithValue("$d", cleanDate);

        var slots = new List<string>();
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
            slots.Add(reader.GetString(0));

        return new { success = true, date = cleanDate, available_slots = slots };
    }

    public object BookClinicAppointment(string patientName, string date, string time, string reason)
    {
        if (string.IsNullOrWhiteSpace(patientName))
            return new { success = false, error = "Patient name is required." };
        if (string.IsNullOrWhiteSpace(reason))
            return new { success = false, error = "Reason for visit is required." };
        var err = ValidateDate(date);
        if (err is not null)
            return new { success = false, error = err };

        var cleanDate = date.Trim();
        var cleanTime = time.Trim();
        var cleanName = patientName.Trim();
        var cleanReason = reason.Trim();

        using var conn = OpenConnection();
        using var tx = conn.BeginTransaction();

        using var update = conn.CreateCommand();
        update.Transaction = tx;
        update.CommandText = @"
            UPDATE clinic_slots
            SET is_booked = 1
            WHERE date = $d AND time = $t AND is_booked = 0";
        update.Parameters.AddWithValue("$d", cleanDate);
        update.Parameters.AddWithValue("$t", cleanTime);

        if (update.ExecuteNonQuery() == 0)
        {
            tx.Rollback();
            return new { success = false, error = $"Slot '{cleanTime}' on {cleanDate} is not available." };
        }

        using var insert = conn.CreateCommand();
        insert.Transaction = tx;
        insert.CommandText = @"
            INSERT INTO clinic_appointments (patient_name, date, time, reason, created_at)
            VALUES ($n, $d, $t, $r, $c);
            SELECT last_insert_rowid();";
        insert.Parameters.AddWithValue("$n", cleanName);
        insert.Parameters.AddWithValue("$d", cleanDate);
        insert.Parameters.AddWithValue("$t", cleanTime);
        insert.Parameters.AddWithValue("$r", cleanReason);
        insert.Parameters.AddWithValue("$c", DateTime.UtcNow.ToString("s"));

        var id = Convert.ToInt32(insert.ExecuteScalar());
        tx.Commit();

        return new
        {
            success = true,
            booking = new ClinicAppointment(id, cleanName, cleanDate, cleanTime, cleanReason, "confirmed")
        };
    }

    public List<ClinicAppointment> ListClinicAppointments(string patientName = "")
    {
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();

        if (!string.IsNullOrWhiteSpace(patientName))
        {
            cmd.CommandText = @"
                SELECT id, patient_name, date, time, reason, status
                FROM clinic_appointments
                WHERE LOWER(patient_name) = LOWER($n) AND status = 'confirmed'
                ORDER BY id";
            cmd.Parameters.AddWithValue("$n", patientName.Trim());
        }
        else
        {
            cmd.CommandText = @"
                SELECT id, patient_name, date, time, reason, status
                FROM clinic_appointments
                WHERE status = 'confirmed'
                ORDER BY id";
        }

        var list = new List<ClinicAppointment>();
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            list.Add(new ClinicAppointment(
                reader.GetInt32(0),
                reader.GetString(1),
                reader.GetString(2),
                reader.GetString(3),
                reader.GetString(4),
                reader.GetString(5)
            ));
        }
        return list;
    }

    public object CancelClinicAppointment(int appointmentId)
    {
        using var conn = OpenConnection();
        using var tx = conn.BeginTransaction();

        using var select = conn.CreateCommand();
        select.Transaction = tx;
        select.CommandText = "SELECT date, time, status FROM clinic_appointments WHERE id = $id";
        select.Parameters.AddWithValue("$id", appointmentId);

        using var reader = select.ExecuteReader();
        if (!reader.Read())
        {
            return new { success = false, error = $"Appointment #{appointmentId} not found." };
        }
        var date = reader.GetString(0);
        var time = reader.GetString(1);
        var status = reader.GetString(2);
        reader.Close();

        if (status != "confirmed")
            return new { success = false, error = $"Appointment #{appointmentId} is already {status}." };

        using var updAppt = conn.CreateCommand();
        updAppt.Transaction = tx;
        updAppt.CommandText = "UPDATE clinic_appointments SET status = 'cancelled' WHERE id = $id";
        updAppt.Parameters.AddWithValue("$id", appointmentId);
        updAppt.ExecuteNonQuery();

        using var updSlot = conn.CreateCommand();
        updSlot.Transaction = tx;
        updSlot.CommandText = "UPDATE clinic_slots SET is_booked = 0 WHERE date = $d AND time = $t";
        updSlot.Parameters.AddWithValue("$d", date);
        updSlot.Parameters.AddWithValue("$t", time);
        updSlot.ExecuteNonQuery();

        tx.Commit();
        return new { success = true, cancelled_id = appointmentId };
    }

    // --- Flower Shop Methods ---

    public List<FlowerItem> ListFlowers()
    {
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT name, price, stock FROM flowers ORDER BY name";

        var list = new List<FlowerItem>();
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            list.Add(new FlowerItem(reader.GetString(0), reader.GetDouble(1), reader.GetInt32(2)));
        }
        return list;
    }

    public object PlaceFlowerOrder(string customerName, string itemName, int quantity, string deliveryDate)
    {
        if (string.IsNullOrWhiteSpace(customerName))
            return new { success = false, error = "Customer name is required." };
        if (quantity <= 0)
            return new { success = false, error = "Quantity must be greater than zero." };
        var err = ValidateDate(deliveryDate);
        if (err is not null)
            return new { success = false, error = err };

        var cleanName = customerName.Trim();
        var cleanItem = itemName.Trim().ToLowerInvariant();
        var cleanDate = deliveryDate.Trim();

        using var conn = OpenConnection();
        using var tx = conn.BeginTransaction();

        using var select = conn.CreateCommand();
        select.Transaction = tx;
        select.CommandText = "SELECT price, stock FROM flowers WHERE name = $n";
        select.Parameters.AddWithValue("$n", cleanItem);

        using var reader = select.ExecuteReader();
        if (!reader.Read())
        {
            return new { success = false, error = $"'{itemName}' not found in catalog." };
        }
        var price = reader.GetDouble(0);
        var stock = reader.GetInt32(1);
        reader.Close();

        if (stock < quantity)
            return new { success = false, error = $"Only {stock} '{cleanItem}' left in stock." };

        using var updStock = conn.CreateCommand();
        updStock.Transaction = tx;
        updStock.CommandText = "UPDATE flowers SET stock = stock - $q WHERE name = $n";
        updStock.Parameters.AddWithValue("$q", quantity);
        updStock.Parameters.AddWithValue("$n", cleanItem);
        updStock.ExecuteNonQuery();

        var total = Math.Round(price * quantity, 2);
        using var insert = conn.CreateCommand();
        insert.Transaction = tx;
        insert.CommandText = @"
            INSERT INTO flower_orders (customer_name, item_name, quantity, delivery_date, total_price, created_at)
            VALUES ($c, $i, $q, $d, $t, $cr);
            SELECT last_insert_rowid();";
        insert.Parameters.AddWithValue("$c", cleanName);
        insert.Parameters.AddWithValue("$i", cleanItem);
        insert.Parameters.AddWithValue("$q", quantity);
        insert.Parameters.AddWithValue("$d", cleanDate);
        insert.Parameters.AddWithValue("$t", total);
        insert.Parameters.AddWithValue("$cr", DateTime.UtcNow.ToString("s"));

        var orderId = Convert.ToInt32(insert.ExecuteScalar());
        tx.Commit();

        return new
        {
            success = true,
            order = new FlowerOrder(orderId, cleanName, cleanItem, quantity, cleanDate, total, "confirmed")
        };
    }

    public List<FlowerOrder> ListFlowerOrders(string customerName = "")
    {
        using var conn = OpenConnection();
        using var cmd = conn.CreateCommand();

        if (!string.IsNullOrWhiteSpace(customerName))
        {
            cmd.CommandText = @"
                SELECT id, customer_name, item_name, quantity, delivery_date, total_price, status
                FROM flower_orders
                WHERE LOWER(customer_name) = LOWER($n) AND status = 'confirmed'
                ORDER BY id";
            cmd.Parameters.AddWithValue("$n", customerName.Trim());
        }
        else
        {
            cmd.CommandText = @"
                SELECT id, customer_name, item_name, quantity, delivery_date, total_price, status
                FROM flower_orders
                WHERE status = 'confirmed'
                ORDER BY id";
        }

        var list = new List<FlowerOrder>();
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            list.Add(new FlowerOrder(
                reader.GetInt32(0),
                reader.GetString(1),
                reader.GetString(2),
                reader.GetInt32(3),
                reader.GetString(4),
                reader.GetDouble(5),
                reader.GetString(6)
            ));
        }
        return list;
    }

    public object CancelFlowerOrder(int orderId)
    {
        using var conn = OpenConnection();
        using var tx = conn.BeginTransaction();

        using var select = conn.CreateCommand();
        select.Transaction = tx;
        select.CommandText = "SELECT item_name, quantity, status FROM flower_orders WHERE id = $id";
        select.Parameters.AddWithValue("$id", orderId);

        using var reader = select.ExecuteReader();
        if (!reader.Read())
            return new { success = false, error = $"Order #{orderId} not found." };

        var itemName = reader.GetString(0);
        var quantity = reader.GetInt32(1);
        var status = reader.GetString(2);
        reader.Close();

        if (status != "confirmed")
            return new { success = false, error = $"Order #{orderId} is already {status}." };

        using var updOrder = conn.CreateCommand();
        updOrder.Transaction = tx;
        updOrder.CommandText = "UPDATE flower_orders SET status = 'cancelled' WHERE id = $id";
        updOrder.Parameters.AddWithValue("$id", orderId);
        updOrder.ExecuteNonQuery();

        using var updStock = conn.CreateCommand();
        updStock.Transaction = tx;
        updStock.CommandText = "UPDATE flowers SET stock = stock + $q WHERE name = $n";
        updStock.Parameters.AddWithValue("$q", quantity);
        updStock.Parameters.AddWithValue("$n", itemName);
        updStock.ExecuteNonQuery();

        tx.Commit();
        return new { success = true, cancelled_id = orderId };
    }
}
