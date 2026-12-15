using Platform.Domain.Common;
using Platform.Shared.Primitives;

namespace Platform.Domain.Logistics;

public sealed class LogisticsBookingVersion : Entity
{
    private LogisticsBookingVersion()
    {
    }

    public LogisticsBookingVersion(Guid logisticsBookingId, int versionNumber, string snapshotJson,
        string? changeReason, string? createdBy)
    {
        LogisticsBookingId = logisticsBookingId;
        VersionNumber = versionNumber;
        SnapshotJson = Guard.NotBlank(snapshotJson, nameof(snapshotJson));
        ChangeReason = changeReason;
        CreatedBy = createdBy;
        CreatedAtUtc = DateTime.UtcNow;
    }

    public Guid LogisticsBookingId { get; private set; }
    public int VersionNumber { get; private set; }
    public string SnapshotJson { get; private set; } = string.Empty;
    public string? ChangeReason { get; private set; }
    public string? CreatedBy { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }
    public LogisticsBooking LogisticsBooking { get; private set; } = null!;
}

public sealed class LogisticsReviewLog : Entity
{
    private LogisticsReviewLog()
    {
    }

    public LogisticsReviewLog(Guid logisticsBookingId, ReviewAction action, string? notes, Guid? performedByUserId)
    {
        LogisticsBookingId = logisticsBookingId;
        Action = action;
        Notes = notes;
        PerformedByUserId = performedByUserId;
        PerformedAtUtc = DateTime.UtcNow;
    }

    public Guid LogisticsBookingId { get; private set; }
    public ReviewAction Action { get; private set; }
    public string? Notes { get; private set; }
    public Guid? PerformedByUserId { get; private set; }
    public DateTime PerformedAtUtc { get; private set; }
    public LogisticsBooking LogisticsBooking { get; private set; } = null!;
}
