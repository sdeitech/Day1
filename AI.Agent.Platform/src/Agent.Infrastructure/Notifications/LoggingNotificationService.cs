using Agent.Application.Abstractions;
using Microsoft.Extensions.Logging;

namespace Agent.Infrastructure.Notifications;

/// <summary>
/// MOCK notification channel: records the notification in logs and the audit trail only.
/// Replace with an email/SMS provider adapter (e.g. Azure Communication Services) – no message is sent.
/// </summary>
public sealed class LoggingNotificationService(ILogger<LoggingNotificationService> logger, IAuditService audit) : INotificationService
{
    public async Task SendAsync(NotificationMessage message, CancellationToken ct)
    {
        logger.LogInformation("[MOCK NOTIFICATION] {Template} for agent {Agent} to recipient {Recipient}",
            message.Template, message.AgentKey, message.RecipientReference);
        await audit.LogAsync("notification.mock_sent", "Notification", message.RecipientReference,
            new { message.Template, keys = message.Data.Keys }, ct);
    }
}
