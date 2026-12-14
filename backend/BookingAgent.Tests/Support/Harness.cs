using BookingAgent.Application;
using BookingAgent.Application.Abstractions;
using BookingAgent.Application.Common;
using BookingAgent.Domain.Entities;
using BookingAgent.Domain.Enums;
using BookingAgent.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace BookingAgent.Tests.Support;

public sealed class FakeClock : IClock
{
    // Monday 2030-01-14 15:00 UTC = 10:00 in New York
    public DateTime UtcNow { get; set; } = new(2030, 1, 14, 15, 0, 0, DateTimeKind.Utc);
}

public sealed class FakePayments : IPaymentGateway
{
    public bool Fail { get; set; }
    public List<string> Refunds { get; } = new();
    public int Authorizations;
    public Task<PaymentResult> AuthorizeAsync(Guid userId, decimal amount, string currency, string idempotencyKey, CancellationToken ct)
    {
        Interlocked.Increment(ref Authorizations);
        return Task.FromResult(Fail ? new PaymentResult(false, null, "declined") : new PaymentResult(true, "PAY-" + idempotencyKey, null));
    }
    public Task<PaymentResult> RefundAsync(string paymentReference, decimal amount, CancellationToken ct)
    { lock (Refunds) Refunds.Add(paymentReference); return Task.FromResult(new PaymentResult(true, "R-" + paymentReference, null)); }
}

public sealed class NoopNotifier : INotificationService
{
    public Task NotifyAsync(Guid userId, string title, string message, CancellationToken ct = default) => Task.CompletedTask;
}

/// <summary>Real EF Core + SQLite (file) database so unique indexes and transactions behave like production.</summary>
public sealed class Harness : IAsyncDisposable
{
    public const string Tz = "America/New_York";
    private readonly string _path = Path.Combine(Path.GetTempPath(), $"ba-test-{Guid.NewGuid():N}.db");
    public ServiceProvider Root { get; }
    public FakeClock Clock { get; } = new();
    public FakePayments Payments { get; } = new();
    public UserContext Alice { get; private set; } = default!;
    public UserContext Bob { get; private set; } = default!;
    public UserContext Staff { get; private set; } = default!;
    public DateOnly Tuesday { get; } = new(2030, 1, 15);

    private Harness()
    {
        var s = new ServiceCollection();
        s.AddLogging();
        s.AddDbContext<AppDbContext>(o => o.UseSqlite($"Data Source={_path}"));
        s.AddScoped<IAppDbContext>(sp => sp.GetRequiredService<AppDbContext>());
        s.AddApplication();
        s.Configure<BusinessOptions>(_ => { });
        s.Replace(ServiceDescriptor.Singleton<IClock>(Clock));
        s.AddSingleton<IPaymentGateway>(Payments);
        s.AddScoped<INotificationService, NoopNotifier>();
        Root = s.BuildServiceProvider();
    }

    public static async Task<Harness> CreateAsync()
    {
        var h = new Harness();
        await using var scope = h.Root.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        await db.Database.EnsureCreatedAsync();
        await DbSeeder.SeedAsync(db, Tz, "Test#Passw0rd1");
        UserContext Ctx(string email, UserRole role) { var u = db.Users.First(x => x.Email == email); return new UserContext(u.Id, role, Tz); }
        h.Alice = Ctx("demo@bookingagent.local", UserRole.Customer);
        h.Bob = Ctx("other@bookingagent.local", UserRole.Customer);
        h.Staff = Ctx("staff@bookingagent.local", UserRole.Staff);
        return h;
    }

    public AsyncServiceScope Scope() => Root.CreateAsyncScope();

    public async Task<T> WithDb<T>(Func<AppDbContext, Task<T>> f)
    {
        await using var s = Scope();
        return await f(s.ServiceProvider.GetRequiredService<AppDbContext>());
    }

    public async Task<Guid> DoctorIdAsync(string specialty, int index = 0) =>
        await WithDb(db => db.Doctors.Where(d => d.Specialty == specialty).OrderBy(d => d.Name).Skip(index).Select(d => d.Id).FirstAsync());

    public async Task<Guid> RestaurantIdAsync(string name) => await WithDb(db => db.Restaurants.Where(r => r.Name == name).Select(r => r.Id).FirstAsync());

    public async Task<CatalogItem> ItemAsync(string name) => await WithDb(db => db.CatalogItems.Include(i => i.Options).FirstAsync(i => i.Name == name));

    /// <summary>UTC instant for a local wall-clock time in the clinic/restaurant zone on the given date.</summary>
    public DateTime Local(DateOnly date, int hour, int minute = 0) =>
        TimeZones.ToUtc(date, new TimeOnly(hour, minute), TimeZones.Find(Tz))!.Value;

    public async ValueTask DisposeAsync()
    {
        await Root.DisposeAsync();
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        try { File.Delete(_path); } catch { /* best effort */ }
    }
}
