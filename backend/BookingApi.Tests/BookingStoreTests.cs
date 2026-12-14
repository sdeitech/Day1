using System.Text.Json.Nodes;
using BookingApi.Services;

namespace BookingApi.Tests;

public class BookingStoreTests : IDisposable
{
    private readonly string _tempDir;
    private readonly BookingStore _store;

    public BookingStoreTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), $"booking_test_{Guid.NewGuid():N}");
        Directory.CreateDirectory(_tempDir);
        _store = new BookingStore(Path.Combine(_tempDir, "test.db"));
    }

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        if (Directory.Exists(_tempDir))
            Directory.Delete(_tempDir, recursive: true);
    }

    [Fact]
    public void BookClinicAppointment_PreventsDoubleBooking_AndRestoresOnCancel()
    {
        var booked = _store.BookClinicAppointment("Alice", "2026-12-12", "10:00 AM", "Checkup");
        var json = System.Text.Json.JsonSerializer.Serialize(booked);
        Assert.Contains("\"success\":true", json);

        var duplicate = _store.BookClinicAppointment("Bob", "2026-12-12", "10:00 AM", "Follow-up");
        var dupJson = System.Text.Json.JsonSerializer.Serialize(duplicate);
        Assert.Contains("\"success\":false", dupJson);

        var appts = _store.ListClinicAppointments();
        Assert.Single(appts);

        var cancelled = _store.CancelClinicAppointment(appts[0].Id);
        Assert.Contains("\"success\":true", System.Text.Json.JsonSerializer.Serialize(cancelled));
        Assert.Empty(_store.ListClinicAppointments());
    }

    [Fact]
    public void PlaceFlowerOrder_DecrementsStock_AndRestoresOnCancel()
    {
        var order = _store.PlaceFlowerOrder("Charlie", "Red Roses", 3, "2026-12-14");
        var json = System.Text.Json.JsonSerializer.Serialize(order);
        Assert.Contains("\"success\":true", json);
        Assert.Contains("\"totalPrice\":75", json, StringComparison.OrdinalIgnoreCase);

        var roses = _store.ListFlowers().First(f => f.Name == "red roses");
        Assert.Equal(12, roses.Stock);

        var orders = _store.ListFlowerOrders();
        Assert.Single(orders);

        _store.CancelFlowerOrder(orders[0].Id);
        roses = _store.ListFlowers().First(f => f.Name == "red roses");
        Assert.Equal(15, roses.Stock);
    }

    [Fact]
    public void ExecuteTool_DispatchesClinicAndFlowerTools()
    {
        var agent = new BookingAgentService(_store, new HttpClient());
        var res = agent.ExecuteTool("list_flowers", new JsonObject());
        var json = System.Text.Json.JsonSerializer.Serialize(res);
        Assert.Contains("red roses", json);
    }
}
