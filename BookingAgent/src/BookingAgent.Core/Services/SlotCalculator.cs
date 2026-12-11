using System.Globalization;
using BookingAgent.Core.Domain;

namespace BookingAgent.Core.Services;

/// <summary>
/// The one place that decides which appointment times exist on a date. Pure (no I/O) so it is easy to test, and used
/// by booking, availability listing and the "would this change strand a booking?" check, so they can never disagree.
/// </summary>
public static class SlotCalculator
{
    public static TimeOnly ParseTime(string hhmm)
        => TimeOnly.ParseExact(hhmm, "HH:mm", CultureInfo.InvariantCulture);

    /// <param name="schedule">The doctor's own schedule, or null to use the clinic default grid.</param>
    /// <param name="timeOff">The doctor's days off (any that cover <paramref name="date"/> remove every slot).</param>
    public static IReadOnlyList<TimeOnly> SlotsFor(
        DateOnly date, ClinicOptions clinicDefaults, DoctorSchedule? schedule, IEnumerable<DoctorTimeOff> timeOff)
    {
        if (timeOff.Any(t => date >= t.StartDate && date <= t.EndDate))
            return [];

        if (schedule is null)
        {
            return clinicDefaults.WorkingDays.Contains(date.DayOfWeek)
                ? clinicDefaults.SlotTimes.Select(ParseTime).Distinct().Order().ToList()
                : [];
        }

        // A non-positive slot length can only come from corrupt data; offering nothing is safer than looping forever.
        if (schedule.SlotMinutes <= 0)
            return [];

        var slots = new SortedSet<TimeOnly>();
        foreach (var block in schedule.Blocks.Where(b => b.Day == date.DayOfWeek))
        {
            var from = block.Start.Hour * 60 + block.Start.Minute;
            var to = block.End.Hour * 60 + block.End.Minute;
            for (var minute = from; minute + schedule.SlotMinutes <= to; minute += schedule.SlotMinutes)
                slots.Add(new TimeOnly(minute / 60, minute % 60));
        }
        return slots.ToList();
    }
}
