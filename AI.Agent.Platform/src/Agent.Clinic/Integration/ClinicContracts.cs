namespace Agent.Clinic.Integration;

// Integration contracts for the clinic practice-management system.
// PROPOSED – the real clinic API has not been documented yet (see docs/04-API-Gap-Analysis.md).

public sealed record ClinicDto(string Id, string Name, string Address, string Phone);
public sealed record SpecialtyDto(string Id, string Name);
public sealed record ProviderDto(string Id, string Name, string SpecialtyId, string Specialty, string ClinicId, string ClinicName);
public sealed record AppointmentTypeDto(string Id, string Name, int DurationMinutes, IReadOnlyList<string> SpecialtyIds, bool NewPatientsOnly);
public sealed record SlotDto(string SlotId, string ProviderId, string ProviderName, string ClinicId, string ClinicName, DateTime Start, DateTime End, bool Available);
public sealed record PatientDto(string Id, string FirstName);
public sealed record RegisterPatientRequest(string FirstName, string LastName, DateOnly DateOfBirth, string Phone, string? Email);
public sealed record BookAppointmentRequest(string PatientId, string SlotId, string AppointmentTypeId, string Reason);
public sealed record AppointmentDto(string Id, string PatientId, string Status, string ProviderName, string ClinicName, DateTime Start,
    string AppointmentType, string Reason, string SlotId);

public interface IPatientService
{
    /// <summary>Approved verification: last name + date of birth + last 4 digits of the phone number on file.</summary>
    Task<PatientDto?> VerifyPatientAsync(string lastName, DateOnly dateOfBirth, string phoneLast4, CancellationToken ct);
    Task<PatientDto> RegisterPatientAsync(RegisterPatientRequest request, CancellationToken ct);
}

public interface IProviderService
{
    Task<IReadOnlyList<ClinicDto>> GetClinicsAsync(CancellationToken ct);
    Task<IReadOnlyList<SpecialtyDto>> GetSpecialtiesAsync(CancellationToken ct);
    Task<IReadOnlyList<ProviderDto>> SearchProvidersAsync(string? specialty, string? clinicId, string? name, CancellationToken ct);
    Task<IReadOnlyList<AppointmentTypeDto>> GetAppointmentTypesAsync(string? specialtyId, CancellationToken ct);
}

public interface IAppointmentService
{
    Task<IReadOnlyList<SlotDto>> GetAvailableSlotsAsync(string? specialtyId, string? providerId, string? clinicId, DateOnly from, DateOnly to, CancellationToken ct);
    Task<SlotDto?> GetSlotAsync(string slotId, CancellationToken ct);
    /// <summary>Idempotent: the same key returns the same appointment. Throws BusinessRuleException when the slot is taken.</summary>
    Task<AppointmentDto> BookAppointmentAsync(BookAppointmentRequest request, string idempotencyKey, CancellationToken ct);
    Task<AppointmentDto> RescheduleAppointmentAsync(string appointmentId, string newSlotId, string idempotencyKey, CancellationToken ct);
    Task<AppointmentDto> CancelAppointmentAsync(string appointmentId, string reason, string idempotencyKey, CancellationToken ct);
    Task<AppointmentDto?> GetAppointmentAsync(string appointmentId, CancellationToken ct);
    Task<IReadOnlyList<AppointmentDto>> GetPatientAppointmentsAsync(string patientId, CancellationToken ct);
    /// <summary>Transaction status reconciliation by idempotency key (null = never received).</summary>
    Task<AppointmentDto?> FindByIdempotencyKeyAsync(string idempotencyKey, CancellationToken ct);
}

/// <summary>Facade over the clinic business system.</summary>
public interface IClinicApiClient : IPatientService, IProviderService, IAppointmentService
{
    bool IsMock { get; }
    string BaseUrl { get; }
}

public sealed class ClinicOptions
{
    public const string Section = "Agents:Clinic";
    /// <summary>"Mock" (synthetic in-memory system) or "Live" (requires a real adapter – not yet available).</summary>
    public string Mode { get; set; } = "Mock";
    public string BaseUrl { get; set; } = "mock://clinic";
    public bool AllowRegistration { get; set; } = true;
    public string EmergencyNumber { get; set; } = "911";
    public string TimeZone { get; set; } = "UTC";
    public int MaxSlotsReturned { get; set; } = 12;
    public int BookingHorizonDays { get; set; } = 60;
}
