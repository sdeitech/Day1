using BookingAgent.Domain.Common;
using BookingAgent.Domain.Enums;

namespace BookingAgent.Domain.Entities;

public class Clinic : BaseEntity
{
    public string Name { get; set; } = default!;
    public string Address { get; set; } = default!;
    public string City { get; set; } = default!;
    public string TimeZoneId { get; set; } = "UTC";
    public TimeOnly OpensAt { get; set; } = new(8, 0);
    public TimeOnly ClosesAt { get; set; } = new(18, 0);
    public bool IsActive { get; set; } = true;
    public List<Doctor> Doctors { get; set; } = new();
}

public class Doctor : BaseEntity
{
    public Guid ClinicId { get; set; }
    public Clinic? Clinic { get; set; }
    public string Name { get; set; } = default!;
    /// <summary>Normalized specialty code, e.g. DENTAL, CARDIOLOGY, GENERAL, DERMATOLOGY.</summary>
    public string Specialty { get; set; } = default!;
    public int SlotMinutes { get; set; } = 30;
    public bool IsActive { get; set; } = true;
    public List<DoctorSchedule> Schedules { get; set; } = new();
}

public class DoctorSchedule : BaseEntity
{
    public Guid DoctorId { get; set; }
    public Doctor? Doctor { get; set; }
    public DayOfWeek DayOfWeek { get; set; }
    public TimeOnly StartTime { get; set; }
    public TimeOnly EndTime { get; set; }
}

public class Appointment : BaseEntity
{
    public string Reference { get; set; } = default!;
    public Guid UserId { get; set; }
    public Guid DoctorId { get; set; }
    public Doctor? Doctor { get; set; }
    public Guid ClinicId { get; set; }
    public Clinic? Clinic { get; set; }
    public DateTime StartUtc { get; set; }
    public DateTime EndUtc { get; set; }
    public string AppointmentType { get; set; } = "CONSULTATION";
    public AppointmentStatus Status { get; set; } = AppointmentStatus.Scheduled;
    /// <summary>Minimal PII: name + phone only. No clinical details are stored here.</summary>
    public string PatientName { get; set; } = default!;
    public string? ContactPhone { get; set; }
}
