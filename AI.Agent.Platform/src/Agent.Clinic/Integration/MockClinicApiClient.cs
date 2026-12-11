using System.Collections.Concurrent;
using Agent.Application.Abstractions;
using Microsoft.Extensions.Options;

namespace Agent.Clinic.Integration;

/// <summary>
/// MOCK clinic system with SYNTHETIC data. Behaves like an authoritative backend: atomic slot booking
/// (only one booking per slot succeeds), idempotency keys, ownership data and status lookups.
/// State is in memory and resets on restart. Never enabled in Production (startup guard).
/// </summary>
public sealed class MockClinicApiClient : IClinicApiClient
{
    private readonly TimeProvider _time;
    private readonly ClinicOptions _options;
    private readonly object _gate = new();
    private readonly Dictionary<string, string> _slotOwner = new();               // slotId → appointmentId
    private readonly Dictionary<string, AppointmentDto> _appointments = new();
    private readonly Dictionary<string, string> _idempotency = new();             // key → appointmentId
    private readonly ConcurrentDictionary<string, MockPatient> _patients = new();

    private static readonly ClinicDto[] Clinics =
    [
        new("clinic-downtown", "Downtown Health Center (Demo)", "100 Demo Street, Suite 2", "+1-555-0100"),
        new("clinic-riverside", "Riverside Medical Clinic (Demo)", "45 Sample Avenue", "+1-555-0200"),
    ];

    private static readonly SpecialtyDto[] Specialties =
    [
        new("orthopedics", "Orthopedics"), new("cardiology", "Cardiology"), new("dermatology", "Dermatology"),
        new("family-medicine", "Family Medicine"), new("pediatrics", "Pediatrics"),
    ];

    private static readonly ProviderDto[] Providers =
    [
        new("prov-ortho-1", "Dr. Maya Patel (Demo)", "orthopedics", "Orthopedics", "clinic-downtown", Clinics[0].Name),
        new("prov-ortho-2", "Dr. Lucas Romero (Demo)", "orthopedics", "Orthopedics", "clinic-riverside", Clinics[1].Name),
        new("prov-cardio-1", "Dr. Hannah Okafor (Demo)", "cardiology", "Cardiology", "clinic-downtown", Clinics[0].Name),
        new("prov-derm-1", "Dr. Ethan Brooks (Demo)", "dermatology", "Dermatology", "clinic-riverside", Clinics[1].Name),
        new("prov-fam-1", "Dr. Sofia Nguyen (Demo)", "family-medicine", "Family Medicine", "clinic-downtown", Clinics[0].Name),
        new("prov-fam-2", "Dr. Daniel Kim (Demo)", "family-medicine", "Family Medicine", "clinic-riverside", Clinics[1].Name),
        new("prov-peds-1", "Dr. Grace Liu (Demo)", "pediatrics", "Pediatrics", "clinic-riverside", Clinics[1].Name),
    ];

    private static readonly AppointmentTypeDto[] AppointmentTypes =
    [
        new("new-consult", "New patient consultation", 30, [.. Specialties.Select(s => s.Id)], true),
        new("follow-up", "Follow-up visit", 30, [.. Specialties.Select(s => s.Id)], false),
        new("annual-physical", "Annual physical", 30, ["family-medicine", "pediatrics"], false),
        new("skin-check", "Skin check", 30, ["dermatology"], false),
        new("sports-injury", "Sports injury assessment", 30, ["orthopedics"], false),
    ];

    public MockClinicApiClient(TimeProvider time, IOptions<ClinicOptions> options)
    {
        _time = time;
        _options = options.Value;
        // Synthetic test patients (documented in README). Not real people.
        foreach (var p in new[]
                 {
                     new MockPatient("pat-1001", "Alex", "Morgan", new DateOnly(1985, 4, 12), "+1-555-010-1234"),
                     new MockPatient("pat-1002", "Sam", "Rivera", new DateOnly(1990, 9, 30), "+1-555-010-5678"),
                     new MockPatient("pat-1003", "Jordan", "Lee", new DateOnly(1978, 1, 5), "+1-555-010-9012"),
                 })
            _patients[p.Id] = p;
    }

    public bool IsMock => true;
    public string BaseUrl => _options.BaseUrl;

    // ---------------- Patients ----------------

    public Task<PatientDto?> VerifyPatientAsync(string lastName, DateOnly dateOfBirth, string phoneLast4, CancellationToken ct)
    {
        var match = _patients.Values.FirstOrDefault(p =>
            string.Equals(p.LastName, lastName.Trim(), StringComparison.OrdinalIgnoreCase)
            && p.DateOfBirth == dateOfBirth
            && Digits(p.Phone).EndsWith(Digits(phoneLast4), StringComparison.Ordinal) && Digits(phoneLast4).Length == 4);
        return Task.FromResult(match is null ? null : new PatientDto(match.Id, match.FirstName));
    }

    public Task<PatientDto> RegisterPatientAsync(RegisterPatientRequest request, CancellationToken ct)
    {
        var duplicate = _patients.Values.FirstOrDefault(p => string.Equals(p.LastName, request.LastName, StringComparison.OrdinalIgnoreCase)
                                                             && p.DateOfBirth == request.DateOfBirth
                                                             && Digits(p.Phone) == Digits(request.Phone));
        if (duplicate is not null)
            throw new BusinessRuleException("patient_exists", "A patient record already exists with these details. Please verify as an existing patient.");

        var patient = new MockPatient($"pat-{Random.Shared.Next(2000, 9999)}-{Guid.NewGuid().ToString("N")[..4]}",
            request.FirstName.Trim(), request.LastName.Trim(), request.DateOfBirth, request.Phone);
        _patients[patient.Id] = patient;
        return Task.FromResult(new PatientDto(patient.Id, patient.FirstName));
    }

    // ---------------- Directory ----------------

    public Task<IReadOnlyList<ClinicDto>> GetClinicsAsync(CancellationToken ct) => Task.FromResult<IReadOnlyList<ClinicDto>>(Clinics);

    public Task<IReadOnlyList<SpecialtyDto>> GetSpecialtiesAsync(CancellationToken ct) => Task.FromResult<IReadOnlyList<SpecialtyDto>>(Specialties);

    public Task<IReadOnlyList<ProviderDto>> SearchProvidersAsync(string? specialty, string? clinicId, string? name, CancellationToken ct)
    {
        IEnumerable<ProviderDto> q = Providers;
        if (!string.IsNullOrWhiteSpace(specialty))
            q = q.Where(p => p.SpecialtyId.Contains(Normalize(specialty), StringComparison.OrdinalIgnoreCase)
                             || p.Specialty.Contains(specialty.Trim(), StringComparison.OrdinalIgnoreCase)
                             || Normalize(specialty).StartsWith(p.SpecialtyId[..Math.Min(5, p.SpecialtyId.Length)], StringComparison.OrdinalIgnoreCase));
        if (!string.IsNullOrWhiteSpace(clinicId)) q = q.Where(p => p.ClinicId == clinicId);
        if (!string.IsNullOrWhiteSpace(name)) q = q.Where(p => p.Name.Contains(name.Trim(), StringComparison.OrdinalIgnoreCase));
        return Task.FromResult<IReadOnlyList<ProviderDto>>([.. q]);
    }

    public Task<IReadOnlyList<AppointmentTypeDto>> GetAppointmentTypesAsync(string? specialtyId, CancellationToken ct) =>
        Task.FromResult<IReadOnlyList<AppointmentTypeDto>>([.. AppointmentTypes.Where(t => string.IsNullOrWhiteSpace(specialtyId) || t.SpecialtyIds.Contains(Normalize(specialtyId)))]);

    // ---------------- Availability & appointments ----------------

    public Task<IReadOnlyList<SlotDto>> GetAvailableSlotsAsync(string? specialtyId, string? providerId, string? clinicId, DateOnly from, DateOnly to, CancellationToken ct)
    {
        var today = Today();
        if (from < today) from = today;
        if (to > today.AddDays(_options.BookingHorizonDays)) to = today.AddDays(_options.BookingHorizonDays);
        var providers = Providers.Where(p =>
            (string.IsNullOrWhiteSpace(providerId) || p.Id == providerId)
            && (string.IsNullOrWhiteSpace(clinicId) || p.ClinicId == clinicId)
            && (string.IsNullOrWhiteSpace(specialtyId) || p.SpecialtyId == Normalize(specialtyId)));

        var now = Now();
        var slots = new List<SlotDto>();
        lock (_gate)
        {
            foreach (var provider in providers)
                for (var day = from; day <= to; day = day.AddDays(1))
                    foreach (var slot in GenerateSlots(provider, day))
                        if (slot.Start > now && !_slotOwner.ContainsKey(slot.SlotId) && !IsPreBooked(slot.SlotId))
                            slots.Add(slot);
        }
        return Task.FromResult<IReadOnlyList<SlotDto>>([.. slots.OrderBy(s => s.Start)]);
    }

    public Task<SlotDto?> GetSlotAsync(string slotId, CancellationToken ct)
    {
        var slot = ParseSlot(slotId);
        if (slot is null) return Task.FromResult<SlotDto?>(null);
        lock (_gate)
        {
            var available = slot.Start > Now() && !_slotOwner.ContainsKey(slotId) && !IsPreBooked(slotId);
            return Task.FromResult<SlotDto?>(slot with { Available = available });
        }
    }

    public Task<AppointmentDto> BookAppointmentAsync(BookAppointmentRequest request, string idempotencyKey, CancellationToken ct)
    {
        lock (_gate)
        {
            if (_idempotency.TryGetValue(idempotencyKey, out var existingId)) return Task.FromResult(_appointments[existingId]);
            if (!_patients.ContainsKey(request.PatientId)) throw new BusinessRuleException("patient_not_found", "Patient record not found.");
            var slot = ParseSlot(request.SlotId) ?? throw new BusinessRuleException("slot_not_found", "That time slot does not exist.");
            if (slot.Start <= Now() || _slotOwner.ContainsKey(slot.SlotId) || IsPreBooked(slot.SlotId))
                throw new BusinessRuleException("slot_unavailable", "Sorry, that time slot has just been taken.");
            var type = AppointmentTypes.FirstOrDefault(t => t.Id == request.AppointmentTypeId)
                       ?? throw new BusinessRuleException("invalid_appointment_type", "Unknown appointment type.");

            var appointment = new AppointmentDto($"APT-{Guid.NewGuid().ToString("N")[..8].ToUpperInvariant()}", request.PatientId, "booked",
                slot.ProviderName, slot.ClinicName, slot.Start, type.Name, request.Reason, slot.SlotId);
            _appointments[appointment.Id] = appointment;
            _slotOwner[slot.SlotId] = appointment.Id;
            _idempotency[idempotencyKey] = appointment.Id;
            return Task.FromResult(appointment);
        }
    }

    public Task<AppointmentDto> RescheduleAppointmentAsync(string appointmentId, string newSlotId, string idempotencyKey, CancellationToken ct)
    {
        lock (_gate)
        {
            if (_idempotency.TryGetValue(idempotencyKey, out var existingId)) return Task.FromResult(_appointments[existingId]);
            var current = _appointments.GetValueOrDefault(appointmentId) ?? throw new BusinessRuleException("appointment_not_found", "Appointment not found.");
            if (current.Status != "booked") throw new BusinessRuleException("appointment_not_active", $"The appointment is {current.Status} and cannot be rescheduled.");
            var slot = ParseSlot(newSlotId) ?? throw new BusinessRuleException("slot_not_found", "That time slot does not exist.");
            if (slot.Start <= Now() || _slotOwner.ContainsKey(slot.SlotId) || IsPreBooked(slot.SlotId))
                throw new BusinessRuleException("slot_unavailable", "Sorry, that time slot has just been taken.");

            _slotOwner.Remove(current.SlotId);
            var updated = current with { Start = slot.Start, ProviderName = slot.ProviderName, ClinicName = slot.ClinicName, SlotId = slot.SlotId };
            _appointments[appointmentId] = updated;
            _slotOwner[slot.SlotId] = appointmentId;
            _idempotency[idempotencyKey] = appointmentId;
            return Task.FromResult(updated);
        }
    }

    public Task<AppointmentDto> CancelAppointmentAsync(string appointmentId, string reason, string idempotencyKey, CancellationToken ct)
    {
        lock (_gate)
        {
            if (_idempotency.TryGetValue(idempotencyKey, out var existingId)) return Task.FromResult(_appointments[existingId]);
            var current = _appointments.GetValueOrDefault(appointmentId) ?? throw new BusinessRuleException("appointment_not_found", "Appointment not found.");
            if (current.Status != "booked") throw new BusinessRuleException("appointment_not_active", $"The appointment is already {current.Status}.");
            var cancelled = current with { Status = "cancelled" };
            _appointments[appointmentId] = cancelled;
            _slotOwner.Remove(current.SlotId);
            _idempotency[idempotencyKey] = appointmentId;
            return Task.FromResult(cancelled);
        }
    }

    public Task<AppointmentDto?> GetAppointmentAsync(string appointmentId, CancellationToken ct)
    {
        lock (_gate) return Task.FromResult(_appointments.GetValueOrDefault(appointmentId));
    }

    public Task<IReadOnlyList<AppointmentDto>> GetPatientAppointmentsAsync(string patientId, CancellationToken ct)
    {
        lock (_gate) return Task.FromResult<IReadOnlyList<AppointmentDto>>([.. _appointments.Values.Where(a => a.PatientId == patientId).OrderBy(a => a.Start)]);
    }

    public Task<AppointmentDto?> FindByIdempotencyKeyAsync(string idempotencyKey, CancellationToken ct)
    {
        lock (_gate)
            return Task.FromResult(_idempotency.TryGetValue(idempotencyKey, out var id) ? _appointments[id] : null);
    }

    // ---------------- Helpers ----------------

    private IEnumerable<SlotDto> GenerateSlots(ProviderDto provider, DateOnly day)
    {
        if (day.DayOfWeek == DayOfWeek.Sunday) yield break;
        var endHour = day.DayOfWeek == DayOfWeek.Saturday ? 12 : 17;
        for (var minutes = 9 * 60; minutes < endHour * 60; minutes += 30)
        {
            if (minutes is >= 12 * 60 and < 13 * 60) continue; // lunch
            var start = day.ToDateTime(new TimeOnly(minutes / 60, minutes % 60));
            yield return new SlotDto($"slot-{provider.Id}-{start:yyyyMMddHHmm}", provider.Id, provider.Name, provider.ClinicId, provider.ClinicName,
                start, start.AddMinutes(30), true);
        }
    }

    private static SlotDto? ParseSlot(string slotId)
    {
        // slot-{providerId}-{yyyyMMddHHmm}
        if (string.IsNullOrWhiteSpace(slotId) || !slotId.StartsWith("slot-", StringComparison.Ordinal) || slotId.Length < 18) return null;
        var stamp = slotId[^12..];
        var providerId = slotId[5..^13];
        var provider = Providers.FirstOrDefault(p => p.Id == providerId);
        if (provider is null || !DateTime.TryParseExact(stamp, "yyyyMMddHHmm", null, System.Globalization.DateTimeStyles.None, out var start)) return null;
        var valid = start.DayOfWeek != DayOfWeek.Sunday && start.Minute % 30 == 0 && start.Hour >= 9 && start.Hour < 17 && start.Hour != 12
                    && !(start.DayOfWeek == DayOfWeek.Saturday && start.Hour >= 12);
        return valid ? new SlotDto(slotId, provider.Id, provider.Name, provider.ClinicId, provider.ClinicName, start, start.AddMinutes(30), true) : null;
    }

    /// <summary>Deterministically marks ~35% of slots as already booked so availability looks realistic.</summary>
    private static bool IsPreBooked(string slotId)
    {
        var hash = 17;
        foreach (var c in slotId) hash = unchecked(hash * 31 + c);
        return Math.Abs(hash % 100) < 35;
    }

    private DateTime Now() => TimeZoneInfo.ConvertTime(_time.GetUtcNow(), Zone()).DateTime;
    private DateOnly Today() => DateOnly.FromDateTime(Now());
    private TimeZoneInfo Zone()
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById(_options.TimeZone); } catch (Exception) { return TimeZoneInfo.Utc; }
    }

    private static string Digits(string value) => new([.. value.Where(char.IsDigit)]);
    private static string Normalize(string value) => value.Trim().ToLowerInvariant().Replace(' ', '-').Replace("orthopaedic", "orthopedic")
        .Replace("orthopedic", "orthopedics").Replace("orthopedicss", "orthopedics");

    private sealed record MockPatient(string Id, string FirstName, string LastName, DateOnly DateOfBirth, string Phone);
}
