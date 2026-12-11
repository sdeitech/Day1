namespace BookingAgent.Core.Domain;

public enum AppointmentStatus { Confirmed = 0, Cancelled = 1 }

public enum OrderStatus { Placed = 0, Cancelled = 1 }

public enum PendingActionStatus
{
    Pending = 0,
    Executing = 1,
    Executed = 2,
    Failed = 3,
    Declined = 4,
    Expired = 5,
}

public class Doctor
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string Specialty { get; set; } = "";
    public string Clinic { get; set; } = "";
    public decimal Fee { get; set; }
}

public class Appointment
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string BookingReference { get; set; } = "";
    public string UserId { get; set; } = "";
    public int DoctorId { get; set; }
    public Doctor? Doctor { get; set; }
    /// <summary>Clinic-local start time.</summary>
    public DateTime StartTime { get; set; }
    public string Reason { get; set; } = "";
    public AppointmentStatus Status { get; set; } = AppointmentStatus.Confirmed;
    public DateTime CreatedUtc { get; set; }
}

public class Bouquet
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public decimal Price { get; set; }
    public bool InStock { get; set; }
}

public class FlowerOrder
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string OrderReference { get; set; } = "";
    /// <summary>Deterministic idempotency key; unique, so the same order can never be stored twice.</summary>
    public string OrderKey { get; set; } = "";
    public string UserId { get; set; } = "";
    public int BouquetId { get; set; }
    public Bouquet? Bouquet { get; set; }
    public string RecipientName { get; set; } = "";
    public string DeliveryAddress { get; set; } = "";
    public DateOnly DeliveryDate { get; set; }
    public string CardMessage { get; set; } = "";
    public decimal ItemPrice { get; set; }
    public decimal DeliveryFee { get; set; }
    public decimal Total { get; set; }
    public OrderStatus Status { get; set; } = OrderStatus.Placed;
    public DateTime CreatedUtc { get; set; }
}

public class Conversation
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public string UserId { get; set; } = "";
    public DateTime CreatedUtc { get; set; }
    public DateTime UpdatedUtc { get; set; }
}

public class ConversationMessage
{
    public long Id { get; set; }
    public Guid ConversationId { get; set; }
    /// <summary>0-based position in the conversation. (ConversationId, Sequence) is unique.</summary>
    public int Sequence { get; set; }
    public string Role { get; set; } = "";
    public string ContentJson { get; set; } = "";
    public DateTime CreatedUtc { get; set; }
}

/// <summary>
/// A commitment (booking, order) the model asked for, waiting for the human to approve it.
/// Nothing is executed until the authenticated user resolves it.
/// </summary>
public class PendingAction
{
    public Guid Id { get; set; } = Guid.NewGuid();
    public Guid ConversationId { get; set; }
    public string UserId { get; set; } = "";
    public string ToolUseId { get; set; } = "";
    public string ToolName { get; set; } = "";
    public string InputJson { get; set; } = "";
    /// <summary>The confirmation prompt shown to the user (title, lines, fingerprint).</summary>
    public string PromptJson { get; set; } = "";
    /// <summary>Tool results already computed for sibling tool calls of the same model turn.</summary>
    public string SiblingResultsJson { get; set; } = "[]";
    public PendingActionStatus Status { get; set; } = PendingActionStatus.Pending;
    public DateTime CreatedUtc { get; set; }
    public DateTime ExpiresUtc { get; set; }
    public DateTime? ResolvedUtc { get; set; }
}

/// <summary>
/// Links a signed-in account to the doctor record it may manage. This table, not anything the browser sends,
/// decides who is a doctor. In production it is maintained by the clinic's admin/identity process.
/// </summary>
public class DoctorAccount
{
    public int Id { get; set; }
    public string UserId { get; set; } = "";
    public int DoctorId { get; set; }
    public Doctor? Doctor { get; set; }
}

/// <summary>
/// A doctor's own weekly working hours. A doctor with no row here uses the clinic default grid; a doctor with a row
/// (even with no blocks, meaning "not taking appointments") uses exactly what is stored. <see cref="Version"/> is an
/// optimistic-concurrency token so two edits cannot silently overwrite each other.
/// </summary>
public class DoctorSchedule
{
    public int DoctorId { get; set; }
    public int SlotMinutes { get; set; }
    public int Version { get; set; }
    public DateTime UpdatedUtc { get; set; }
    public List<WorkingBlock> Blocks { get; set; } = [];
}

/// <summary>One stretch of working time on one weekday (clinic-local), e.g. Monday 09:00-12:00.</summary>
public class WorkingBlock
{
    public int Id { get; set; }
    public int DoctorId { get; set; }
    public DayOfWeek Day { get; set; }
    public TimeOnly Start { get; set; }
    public TimeOnly End { get; set; }
}

/// <summary>Whole days off (inclusive range). No slot is offered on these dates.</summary>
public class DoctorTimeOff
{
    public int Id { get; set; }
    public int DoctorId { get; set; }
    public DateOnly StartDate { get; set; }
    public DateOnly EndDate { get; set; }
    public string Note { get; set; } = "";
}
