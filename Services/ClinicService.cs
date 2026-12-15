namespace ClinicFlowerAgent.Services;

public sealed class ClinicService
{
    private readonly List<Doctor> _doctors =
    [
        new("DOC001", "Dr. Meera Shah", "Dentist", "Panvel"),
        new("DOC002", "Dr. Arjun Rao", "Cardiologist", "Navi Mumbai"),
        new("DOC003", "Dr. Kavita Patil", "General Physician", "Panvel")
    ];
    private readonly List<Appointment> _appointments = [];

    public IReadOnlyList<Doctor> GetDoctors() => _doctors;

    public IReadOnlyList<string> GetSlots(string doctorId, DateOnly date)
    {
        if (!_doctors.Any(d => d.Id.Equals(doctorId, StringComparison.OrdinalIgnoreCase)))
            return [];
        var all = new[] { "09:00", "10:30", "12:00", "15:00", "16:30" };
        var booked = _appointments.Where(a => a.DoctorId == doctorId && a.Date == date).Select(a => a.Slot);
        return all.Except(booked).ToArray();
    }

    public object Book(string doctorId, string patientName, DateOnly date, string slot)
    {
        var doctor = _doctors.FirstOrDefault(d => d.Id.Equals(doctorId, StringComparison.OrdinalIgnoreCase));
        if (doctor is null) return new { success = false, message = "Doctor not found." };
        if (string.IsNullOrWhiteSpace(patientName)) return new { success = false, message = "Patient name is required." };
        if (!GetSlots(doctorId, date).Contains(slot)) return new { success = false, message = "That slot is unavailable. Please choose another available slot." };

        var booking = new Appointment($"APT{_appointments.Count + 1001}", doctorId, patientName, date, slot);
        _appointments.Add(booking);
        return new { success = true, bookingId = booking.Id, doctor = doctor.Name, patientName, date = date.ToString("yyyy-MM-dd"), slot };
    }
}

public sealed record Doctor(string Id, string Name, string Specialty, string Location);
public sealed record Appointment(string Id, string DoctorId, string PatientName, DateOnly Date, string Slot);
