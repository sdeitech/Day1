using BookingAgent.Application.Abstractions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace BookingAgent.API.Hubs;

[Authorize]
public class NotificationHub : Hub { }

public sealed class SubUserIdProvider : IUserIdProvider
{
    public string? GetUserId(HubConnectionContext c) => c.User?.FindFirst("sub")?.Value;
}

/// <summary>Pushes booking/order events to the user's open browser sessions in real time.</summary>
public class SignalRNotificationService : INotificationService
{
    private readonly IHubContext<NotificationHub> _hub;
    private readonly ILogger<SignalRNotificationService> _log;
    public SignalRNotificationService(IHubContext<NotificationHub> hub, ILogger<SignalRNotificationService> log) { _hub = hub; _log = log; }

    public async Task NotifyAsync(Guid userId, string title, string message, CancellationToken ct = default)
    {
        try { await _hub.Clients.User(userId.ToString()).SendAsync("notification", new { title, message, at = DateTime.UtcNow }, ct); }
        catch (Exception ex) { _log.LogWarning(ex, "Notification push failed"); } // never fail a booking because a push failed
    }
}
