using System.Text;

namespace AppointmentAgent;

/// <summary>
/// Builds iCalendar (.ics) files. Double-clicking one adds the event to Outlook,
/// Windows Calendar, Apple Calendar, or Google Calendar (via Import).
/// A cancelled appointment produces a METHOD:CANCEL file with the same UID, which
/// removes the event from calendars that already have it.
/// </summary>
public static class IcsWriter
{
    public static string Build(Appointment appt, BookingConfig config, DateTime nowLocal)
    {
        bool cancelled = !appt.IsActive;
        var sb = new StringBuilder();
        void Line(string s) => sb.Append(Fold(s)).Append("\r\n");

        Line("BEGIN:VCALENDAR");
        Line("VERSION:2.0");
        Line("PRODID:-//AppointmentAgent//EN");
        Line("CALSCALE:GREGORIAN");
        Line(cancelled ? "METHOD:CANCEL" : "METHOD:PUBLISH");
        Line("BEGIN:VEVENT");
        Line($"UID:{appt.Id}@appointment-agent");
        Line($"SEQUENCE:{appt.Sequence}");
        Line($"DTSTAMP:{Utc(nowLocal)}");
        Line($"DTSTART:{Utc(appt.Start)}");
        Line($"DTEND:{Utc(appt.End)}");
        Line($"SUMMARY:{Escape($"{appt.Service} - {appt.ClientName}")}");

        var description = new StringBuilder()
            .Append($"Booking {appt.Id} with {config.BusinessName}\n")
            .Append($"Client: {appt.ClientName}\n");
        if (appt.ClientEmail.Length > 0) description.Append($"Email: {appt.ClientEmail}\n");
        if (appt.ClientPhone.Length > 0) description.Append($"Phone: {appt.ClientPhone}\n");
        if (appt.Notes.Length > 0) description.Append($"Notes: {appt.Notes}\n");
        Line($"DESCRIPTION:{Escape(description.ToString().TrimEnd())}");

        if (config.Location.Length > 0) Line($"LOCATION:{Escape(config.Location)}");
        if (config.OwnerEmail.Length > 0)
        {
            var cn = config.OwnerName.Length > 0 ? config.OwnerName : config.BusinessName;
            Line($"ORGANIZER;CN={Escape(cn)}:mailto:{config.OwnerEmail}");
        }
        Line($"STATUS:{(cancelled ? "CANCELLED" : "CONFIRMED")}");

        if (!cancelled)
        {
            Line("BEGIN:VALARM");
            Line("ACTION:DISPLAY");
            Line("DESCRIPTION:Appointment reminder");
            Line("TRIGGER:-PT30M");
            Line("END:VALARM");
        }

        Line("END:VEVENT");
        Line("END:VCALENDAR");
        return sb.ToString();
    }

    private static string Utc(DateTime local) =>
        TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(local, DateTimeKind.Unspecified), TimeZoneInfo.Local)
            .ToString("yyyyMMdd'T'HHmmss'Z'");

    private static string Escape(string s) =>
        s.Replace("\\", "\\\\").Replace(";", "\\;").Replace(",", "\\,").Replace("\r\n", "\\n").Replace("\n", "\\n");

    // RFC 5545: lines longer than 75 octets are folded with CRLF + space.
    private static string Fold(string line)
    {
        if (Encoding.UTF8.GetByteCount(line) <= 75) return line;
        var sb = new StringBuilder();
        int count = 0;
        foreach (var ch in line)
        {
            int bytes = Encoding.UTF8.GetByteCount(ch.ToString());
            if (count + bytes > 75)
            {
                sb.Append("\r\n ");
                count = 1;
            }
            sb.Append(ch);
            count += bytes;
        }
        return sb.ToString();
    }
}
