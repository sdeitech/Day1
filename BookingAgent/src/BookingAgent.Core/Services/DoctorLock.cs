using System.Collections.Concurrent;

namespace BookingAgent.Core.Services;

/// <summary>
/// Serialises the operations that must not interleave for one doctor: booking a slot and changing that doctor's
/// schedule or time off. Without it a booking could land between the "does this strand a booking?" check and the save.
/// In-process only: a multi-server deployment needs a distributed lock (or a database transaction at the right
/// isolation level) behind this same interface.
/// </summary>
public interface IDoctorLock
{
    Task<IAsyncDisposable> AcquireAsync(int doctorId, CancellationToken ct);
}

public sealed class InProcessDoctorLock : IDoctorLock
{
    // One semaphore per doctor id. The set of doctors is small and bounded, so entries are never removed.
    private readonly ConcurrentDictionary<int, SemaphoreSlim> _locks = new();

    public async Task<IAsyncDisposable> AcquireAsync(int doctorId, CancellationToken ct)
    {
        var gate = _locks.GetOrAdd(doctorId, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        return new Releaser(gate);
    }

    private sealed class Releaser(SemaphoreSlim gate) : IAsyncDisposable
    {
        private int _released;

        public ValueTask DisposeAsync()
        {
            if (Interlocked.Exchange(ref _released, 1) == 0)
                gate.Release();
            return ValueTask.CompletedTask;
        }
    }
}
