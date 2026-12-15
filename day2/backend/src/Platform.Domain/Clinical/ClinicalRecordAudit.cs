using Platform.Domain.Common;
using Platform.Shared.Primitives;

namespace Platform.Domain.Clinical;

public sealed class ClinicalRecordVersion : Entity
{
    private ClinicalRecordVersion()
    {
    }

    public ClinicalRecordVersion(Guid clinicalRecordId, int versionNumber, string snapshotJson, string? changeReason,
        string? createdBy)
    {
        ClinicalRecordId = clinicalRecordId;
        VersionNumber = versionNumber;
        SnapshotJson = Guard.NotBlank(snapshotJson, nameof(snapshotJson));
        ChangeReason = changeReason;
        CreatedBy = createdBy;
        CreatedAtUtc = DateTime.UtcNow;
    }

    public Guid ClinicalRecordId { get; private set; }
    public int VersionNumber { get; private set; }
    public string SnapshotJson { get; private set; } = string.Empty;
    public string? ChangeReason { get; private set; }
    public string? CreatedBy { get; private set; }
    public DateTime CreatedAtUtc { get; private set; }
    public ClinicalRecord ClinicalRecord { get; private set; } = null!;
}

public sealed class ClinicalReviewLog : Entity
{
    private ClinicalReviewLog()
    {
    }

    public ClinicalReviewLog(Guid clinicalRecordId, ReviewAction action, string? notes, Guid? performedByUserId)
    {
        ClinicalRecordId = clinicalRecordId;
        Action = action;
        Notes = notes;
        PerformedByUserId = performedByUserId;
        PerformedAtUtc = DateTime.UtcNow;
    }

    public Guid ClinicalRecordId { get; private set; }
    public ReviewAction Action { get; private set; }
    public string? Notes { get; private set; }
    public Guid? PerformedByUserId { get; private set; }
    public DateTime PerformedAtUtc { get; private set; }
    public ClinicalRecord ClinicalRecord { get; private set; } = null!;
}
