using System.Text.Json;
using BookingAgent.Core;
using BookingAgent.Core.Agent;
using BookingAgent.Core.Repositories;
using BookingAgent.Infrastructure.Persistence;
using BookingAgent.Infrastructure.Persistence.Repositories;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace BookingAgent.Tests;

/// <summary>Deterministic clock: Monday 2026-12-14 08:00, local time == UTC.</summary>
public sealed class FixedTime : TimeProvider
{
    public DateTimeOffset Now { get; set; } = new(2026, 12, 14, 8, 0, 0, TimeSpan.Zero);
    public override DateTimeOffset GetUtcNow() => Now;
    public override TimeZoneInfo LocalTimeZone => TimeZoneInfo.Utc;
}

/// <summary>Plays back scripted model responses and records every request it receives.</summary>
public sealed class FakeAi : IAiChatClient
{
    private readonly Queue<Func<AiResponse>> _script = new();
    public List<AiRequest> Requests { get; } = [];

    public FakeAi Enqueue(AiResponse response) { _script.Enqueue(() => response); return this; }
    public FakeAi EnqueueFailure(Exception ex) { _script.Enqueue(() => throw ex); return this; }

    public Task<AiResponse> CompleteAsync(AiRequest request, CancellationToken ct)
    {
        Requests.Add(request with { Messages = request.Messages.ToList() }); // snapshot: the orchestrator keeps mutating its list
        if (_script.Count == 0) throw new InvalidOperationException("FakeAi script exhausted: the agent made an unexpected extra model call.");
        return Task.FromResult(_script.Dequeue()());
    }

    public static AiResponse Text(string text) => new([new AiBlock(AiBlockKind.Text, Text: text)], AiStopReason.EndTurn);

    public static AiResponse Tool(string id, string name, object input) => new(
        [new AiBlock(AiBlockKind.ToolUse, ToolUseId: id, ToolName: name, InputJson: JsonSerializer.Serialize(input))],
        AiStopReason.ToolUse);

    /// <summary>The tool_result the agent sent back in its most recent request.</summary>
    public AiBlock LastToolResult() =>
        Requests.Last().Messages.Last().Blocks.Last(b => b.Kind == AiBlockKind.ToolResult);
}

public sealed class TestHost : IDisposable
{
    public const string Tomorrow9am = "2026-12-15T09:00";

    private readonly SqliteConnection _connection = new("Data Source=:memory:");
    private readonly ServiceProvider _root;

    public FakeAi Ai { get; } = new();
    public FixedTime Time { get; } = new();

    public TestHost(Dictionary<string, string?>? settings = null)
    {
        _connection.Open();
        var config = new ConfigurationBuilder().AddInMemoryCollection(settings ?? []).Build();

        var services = new ServiceCollection();
        services.AddLogging();
        services.AddBookingAgentCore(config);
        services.AddSingleton<TimeProvider>(Time); // overrides the system clock
        services.AddSingleton<IAiChatClient>(Ai);
        services.AddDbContext<AppDbContext>(o => o.UseSqlite(_connection));
        services.AddScoped<IUnitOfWork>(sp => sp.GetRequiredService<AppDbContext>());
        services.AddScoped<IDoctorRepository, DoctorRepository>();
        services.AddScoped<IAppointmentRepository, AppointmentRepository>();
        services.AddScoped<IDoctorScheduleRepository, DoctorScheduleRepository>();
        services.AddScoped<IBouquetRepository, BouquetRepository>();
        services.AddScoped<IFlowerOrderRepository, FlowerOrderRepository>();
        services.AddScoped<IConversationRepository, ConversationRepository>();
        services.AddScoped<IPendingActionRepository, PendingActionRepository>();
        _root = services.BuildServiceProvider();

        using var scope = _root.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        db.Database.EnsureCreated();
        DbSeeder.SeedDemoDataAsync(db).GetAwaiter().GetResult();
    }

    /// <summary>A fresh DI scope, like one HTTP request (own DbContext).</summary>
    public Scope NewScope() => new(_root.CreateScope());

    public void Dispose()
    {
        _root.Dispose();
        _connection.Dispose();
    }

    public sealed class Scope(IServiceScope inner) : IDisposable
    {
        public IAgentOrchestrator Agent => inner.ServiceProvider.GetRequiredService<IAgentOrchestrator>();
        public AppDbContext Db => inner.ServiceProvider.GetRequiredService<AppDbContext>();
        public T Get<T>() where T : notnull => inner.ServiceProvider.GetRequiredService<T>();
        public void Dispose() => inner.Dispose();
    }
}
