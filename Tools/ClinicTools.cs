using ClinicFlowerAgent.Services;

namespace ClinicFlowerAgent.Tools;

public sealed class ClinicTools(ClinicService clinic)
{
    public object SearchDoctors(string specialty) =>
        clinic.GetDoctors().Where(d => d.Specialty.Contains(specialty, StringComparison.OrdinalIgnoreCase)
            || d.Name.Contains(specialty, StringComparison.OrdinalIgnoreCase)).ToArray();

    public object GetAvailableSlots(string doctorId, string dateText)
    {
        if (!DateOnly.TryParse(dateText, out var date))
            return new { success = false, message = "Invalid date. Use YYYY-MM-DD." };
        if (date < DateOnly.FromDateTime(DateTime.Today))
            return new { success = false, message = "Appointment date cannot be in the past." };
        return new { success = true, doctorId, date = date.ToString("yyyy-MM-dd"), availableSlots = clinic.GetSlots(doctorId, date) };
    }

    public object BookAppointment(string doctorId, string patientName, string dateText, string slot)
    {
        if (!DateOnly.TryParse(dateText, out var date))
            return new { success = false, message = "Invalid date. Use YYYY-MM-DD." };
        if (date < DateOnly.FromDateTime(DateTime.Today))
            return new { success = false, message = "Appointment date cannot be in the past." };
        return clinic.Book(doctorId, patientName, date, slot);
    }
}
