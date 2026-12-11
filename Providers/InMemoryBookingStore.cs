using System.Collections.Concurrent;
using BookingAgent.Abstractions;

namespace BookingAgent.Providers;

public record StoredBooking(string Id, string UserId, string Description, bool Cancelled);

/// <summary>Demo storage. Replace with calls to your real API / database.</summary>
public class InMemoryBookingStore
{
    private readonly ConcurrentDictionary<string, StoredBooking> _bookings = new();
    private readonly ConcurrentDictionary<string, string> _idempotency = new();
    private readonly ConcurrentDictionary<string, bool> _taken = new();
    private int _counter;

    public bool TryReserve(string resourceKey) => _taken.TryAdd(resourceKey, true);
    public bool IsTaken(string resourceKey) => _taken.ContainsKey(resourceKey);
    public void Release(string resourceKey) => _taken.TryRemove(resourceKey, out _);

    public BookingResult Create(string userId, string idempotencyKey, string description, string resourceKey)
    {
        // Same key twice (LLM retry) returns the original booking instead of a duplicate.
        if (_idempotency.TryGetValue(idempotencyKey, out var existing))
            return new BookingResult(true, existing, $"Already booked (id {existing}).");

        if (!TryReserve(resourceKey))
            return new BookingResult(false, null, "That slot was just taken. Please pick another.");

        var id = $"BK-{Interlocked.Increment(ref _counter):D5}";
        _bookings[id] = new StoredBooking(id, userId, description, false);
        _idempotency[idempotencyKey] = id;
        return new BookingResult(true, id, $"Booked. Confirmation id {id}.");
    }

    public StoredBooking? GetOwned(string id, string userId) =>
        _bookings.TryGetValue(id, out var b) && b.UserId == userId ? b : null;

    public bool Cancel(string id, string userId, string resourceKey)
    {
        var b = GetOwned(id, userId);
        if (b is null || b.Cancelled) return false;
        _bookings[id] = b with { Cancelled = true };
        Release(resourceKey);
        return true;
    }
}
