using BookingAgent.Core.Common;
using BookingAgent.Core.Domain;
using BookingAgent.Core.Repositories;
using BookingAgent.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace BookingAgent.Tests;

public class SlotCalculatorTests
{
    private static readonly ClinicOptions Clinic = new();
    private static readonly DateOnly Mon = new(2026, 12, 14);
    private static readonly DateOnly Sat = new(2026, 12, 19);

    private static DoctorSchedule Schedule(int slot, params (DayOfWeek Day, string Start, string End)[] blocks) => new()
    {
        DoctorId = 1,
        SlotMinutes = slot,
        Version = 1,
        Blocks = blocks.Select(b => new WorkingBlock { DoctorId = 1, Day = b.Day, Start = TimeOnly.Parse(b.Start), End = TimeOnly.Parse(b.End) }).ToList(),
    };

    private static string[] Times(IReadOnlyList<TimeOnly> slots) => slots.Select(t => t.ToString("HH:mm")).ToArray();

    [Fact]
    public void Without_a_schedule_the_clinic_default_grid_applies_on_working_days_only()
    {
        Assert.Equal(["09:00", "10:30", "14:00", "16:30"], Times(SlotCalculator.SlotsFor(Mon, Clinic, null, [])));
        Assert.Empty(SlotCalculator.SlotsFor(Sat, Clinic, null, []));
    }

    [Fact]
    public void A_custom_schedule_generates_slots_from_its_blocks()
    {
        var s = Schedule(30, (DayOfWeek.Monday, "09:00", "11:00"));
        Assert.Equal(["09:00", "09:30", "10:00", "10:30"], Times(SlotCalculator.SlotsFor(Mon, Clinic, s, [])));
    }

    [Fact]
    public void A_slot_that_would_overrun_the_end_of_the_block_is_not_offered()
    {
        var s = Schedule(30, (DayOfWeek.Monday, "09:00", "10:20"));
        Assert.Equal(["09:00", "09:30"], Times(SlotCalculator.SlotsFor(Mon, Clinic, s, [])));
    }

    [Fact]
    public void Several_blocks_on_one_day_are_merged_in_order_without_duplicates()
    {
        var s = Schedule(60, (DayOfWeek.Monday, "14:00", "16:00"), (DayOfWeek.Monday, "09:00", "11:00"));
        Assert.Equal(["09:00", "10:00", "14:00", "15:00"], Times(SlotCalculator.SlotsFor(Mon, Clinic, s, [])));
    }

    [Fact]
    public void A_custom_schedule_ignores_the_clinic_default_and_other_weekdays()
    {
        var s = Schedule(30, (DayOfWeek.Tuesday, "09:00", "10:00"));
        Assert.Empty(SlotCalculator.SlotsFor(Mon, Clinic, s, []));          // Monday has no block even though the clinic is open
        Assert.Empty(SlotCalculator.SlotsFor(Sat, Clinic, Schedule(30), []));// empty schedule = not taking appointments
    }

    [Fact]
    public void Time_off_removes_every_slot_on_those_days_inclusive_of_both_ends()
    {
        var off = new DoctorTimeOff { StartDate = Mon, EndDate = Mon.AddDays(2) };
        Assert.Empty(SlotCalculator.SlotsFor(Mon, Clinic, null, [off]));
        Assert.Empty(SlotCalculator.SlotsFor(Mon.AddDays(2), Clinic, null, [off]));
        Assert.NotEmpty(SlotCalculator.SlotsFor(Mon.AddDays(3), Clinic, null, [off]));
        Assert.NotEmpty(SlotCalculator.SlotsFor(Mon.AddDays(-1).AddDays(-2), Clinic, null, [off])); // the Friday before
    }

    [Fact]
    public void Corrupt_slot_length_offers_nothing_instead_of_looping_forever()
    {
        Assert.Empty(SlotCalculator.SlotsFor(Mon, Clinic, Schedule(0, (DayOfWeek.Monday, "09:00", "17:00")), []));
        Assert.Empty(SlotCalculator.SlotsFor(Mon, Clinic, Schedule(-5, (DayOfWeek.Monday, "09:00", "17:00")), []));
    }

    [Fact]
    public void Slots_at_the_end_of_the_day_do_not_wrap_past_midnight()
    {
        var s = Schedule(60, (DayOfWeek.Monday, "22:00", "23:55"));
        Assert.Equal(["22:00"], Times(SlotCalculator.SlotsFor(Mon, Clinic, s, [])));
    }
}

public class DoctorScheduleServiceTests
{
    private const string Doc1 = "dev-doctor-1";
    private const string Doc2 = "dev-doctor-2";
    private static readonly DateOnly Tuesday = new(2026, 12, 15); // "tomorrow" for the fixed clock (Monday 2026-12-14 08:00)

    private static WorkingHoursDto H(DayOfWeek d, string s, string e) => new(d, s, e);

    private static UpdateScheduleCommand Cmd(int version, int slot, params WorkingHoursDto[] hours) => new(version, slot, hours);

    private static async Task<Appointment> BookAsync(TestHost.Scope s, int doctorId, DateTime start, string user = "patient-1")
        => await s.Get<IAppointmentService>().BookAsync(user, doctorId, start, "checkup", default);

    // ------------------------------------------------------------------ authorization

    [Fact]
    public async Task A_patient_account_cannot_use_any_doctor_operation()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var svc = s.Get<IDoctorScheduleService>();
        const string patient = "dev-alice";

        await Assert.ThrowsAsync<ForbiddenException>(() => svc.GetProfileAsync(patient, default));
        await Assert.ThrowsAsync<ForbiddenException>(() => svc.GetScheduleAsync(patient, default));
        await Assert.ThrowsAsync<ForbiddenException>(() => svc.UpdateScheduleAsync(patient, Cmd(0, 30, H(DayOfWeek.Monday, "09:00", "12:00")), default));
        await Assert.ThrowsAsync<ForbiddenException>(() => svc.AddTimeOffAsync(patient, Tuesday, Tuesday, null, default));
        await Assert.ThrowsAsync<ForbiddenException>(() => svc.RemoveTimeOffAsync(patient, 1, default));
        await Assert.ThrowsAsync<ForbiddenException>(() => svc.ListUpcomingAppointmentsAsync(patient, default));
    }

    [Fact]
    public async Task Doctor_profile_comes_from_the_account_link()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var profile = await s.Get<IDoctorScheduleService>().GetProfileAsync(Doc2, default);
        Assert.Equal(2, profile.DoctorId);
        Assert.Equal("Dr. Omar Haddad", profile.Name);
    }

    // ------------------------------------------------------------------ reading and writing the schedule

    [Fact]
    public async Task A_new_doctor_starts_on_the_clinic_default_schedule()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var view = await s.Get<IDoctorScheduleService>().GetScheduleAsync(Doc1, default);

        Assert.False(view.IsCustom);
        Assert.Equal(0, view.Version);
        Assert.Empty(view.Hours);
        Assert.Equal(["09:00", "10:30", "14:00", "16:30"], view.DefaultSlotTimes);
        Assert.Equal(5, view.DefaultWorkingDays.Count);
    }

    [Fact]
    public async Task Clinic_default_times_loaded_from_configuration_are_not_duplicated()
    {
        // The configuration binder APPENDS bound array items to the property's built-in defaults. The shipped
        // appsettings.json lists the same four times, so without de-duplication every default time appears twice.
        using var host = new TestHost(new Dictionary<string, string?>
        {
            ["Clinic:SlotTimes:0"] = "09:00", ["Clinic:SlotTimes:1"] = "10:30",
            ["Clinic:SlotTimes:2"] = "14:00", ["Clinic:SlotTimes:3"] = "16:30",
        });
        using var s = host.NewScope();

        var view = await s.Get<IDoctorScheduleService>().GetScheduleAsync(Doc1, default);
        Assert.Equal(["09:00", "10:30", "14:00", "16:30"], view.DefaultSlotTimes.ToArray());

        var (_, slots) = await s.Get<IAppointmentService>().GetAvailableSlotsAsync(1, Tuesday, default);
        Assert.Equal(4, slots.Count); // and the free-times list has no repeats either
    }

    [Fact]
    public async Task Saving_creates_a_custom_schedule_and_each_save_bumps_the_version_and_replaces_the_blocks()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var svc = s.Get<IDoctorScheduleService>();

        var first = await svc.UpdateScheduleAsync(Doc1, Cmd(0, 30,
            H(DayOfWeek.Sunday, "10:00", "12:00"), H(DayOfWeek.Monday, "14:00", "16:00"), H(DayOfWeek.Monday, "09:00", "12:00")), default);

        Assert.True(first.IsCustom);
        Assert.Equal(1, first.Version);
        // Monday first, Sunday last, earliest range first within a day.
        Assert.Equal([("Monday", "09:00"), ("Monday", "14:00"), ("Sunday", "10:00")], first.Hours.Select(h => (h.Day.ToString(), h.Start)).ToArray());

        var second = await svc.UpdateScheduleAsync(Doc1, Cmd(1, 20, H(DayOfWeek.Friday, "08:00", "09:00")), default);
        Assert.Equal(2, second.Version);
        Assert.Equal(20, second.SlotMinutes);
        var only = Assert.Single(second.Hours);
        Assert.Equal(DayOfWeek.Friday, only.Day);

        using var verify = host.NewScope();
        Assert.Equal(1, await verify.Db.WorkingBlocks.CountAsync(b => b.DoctorId == 1)); // old blocks are gone, not orphaned
    }

    [Fact]
    public async Task An_empty_schedule_is_valid_and_means_no_appointments_can_be_booked()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        await s.Get<IDoctorScheduleService>().UpdateScheduleAsync(Doc1, Cmd(0, 30), default);

        var (_, slots) = await s.Get<IAppointmentService>().GetAvailableSlotsAsync(1, Tuesday, default);
        Assert.Empty(slots);
        await Assert.ThrowsAsync<BusinessRuleException>(() => BookAsync(s, 1, Tuesday.ToDateTime(new TimeOnly(9, 0))));
    }

    [Fact]
    public async Task Saving_with_a_stale_version_is_rejected_and_changes_nothing()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var svc = s.Get<IDoctorScheduleService>();
        await svc.UpdateScheduleAsync(Doc1, Cmd(0, 30, H(DayOfWeek.Monday, "09:00", "12:00")), default);

        var ex = await Assert.ThrowsAsync<ConflictException>(
            () => svc.UpdateScheduleAsync(Doc1, Cmd(0, 30, H(DayOfWeek.Tuesday, "09:00", "12:00")), default));
        Assert.Equal("SCHEDULE_CHANGED", ex.Code);

        var view = await svc.GetScheduleAsync(Doc1, default);
        Assert.Equal(1, view.Version);
        Assert.Equal(DayOfWeek.Monday, Assert.Single(view.Hours).Day);
    }

    [Fact]
    public async Task A_first_save_must_expect_version_zero()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var ex = await Assert.ThrowsAsync<ConflictException>(
            () => s.Get<IDoctorScheduleService>().UpdateScheduleAsync(Doc1, Cmd(3, 30, H(DayOfWeek.Monday, "09:00", "12:00")), default));
        Assert.Equal("SCHEDULE_CHANGED", ex.Code);
    }

    [Fact]
    public async Task The_database_version_check_catches_two_saves_based_on_the_same_version()
    {
        using var host = new TestHost();
        using (var seed = host.NewScope())
            await seed.Get<IDoctorScheduleService>().UpdateScheduleAsync(Doc1, Cmd(0, 30, H(DayOfWeek.Monday, "09:00", "12:00")), default);

        // Two requests load version 1 at the same time; both try to write version 2. The second must lose.
        using var a = host.NewScope();
        using var b = host.NewScope();
        var scheduleA = await a.Get<IDoctorScheduleRepository>().GetScheduleForUpdateAsync(1, default);
        var scheduleB = await b.Get<IDoctorScheduleRepository>().GetScheduleForUpdateAsync(1, default);

        scheduleA!.SlotMinutes = 20; scheduleA.Version = 2;
        await a.Get<IUnitOfWork>().SaveChangesAsync();

        scheduleB!.SlotMinutes = 45; scheduleB.Version = 2;
        await Assert.ThrowsAsync<ConcurrencyConflictException>(() => b.Get<IUnitOfWork>().SaveChangesAsync());
    }

    // ------------------------------------------------------------------ validation

    public static IEnumerable<object?[]> InvalidSchedules()
    {
        WorkingHoursDto[] ok = [H(DayOfWeek.Monday, "09:00", "12:00")];
        yield return ["slot length 0", Cmd(0, 0, ok)];
        yield return ["slot length 7", Cmd(0, 7, ok)];
        yield return ["slot length 500", Cmd(0, 500, ok)];
        yield return ["negative version", Cmd(-1, 30, ok)];
        yield return ["null hours", new UpdateScheduleCommand(0, 30, null)];
        yield return ["unknown weekday", Cmd(0, 30, new WorkingHoursDto((DayOfWeek)99, "09:00", "12:00"))];
        yield return ["time without leading zero", Cmd(0, 30, H(DayOfWeek.Monday, "9:00", "12:00"))];
        yield return ["hour 25", Cmd(0, 30, H(DayOfWeek.Monday, "25:00", "26:00"))];
        yield return ["not on 5 minute boundary", Cmd(0, 30, H(DayOfWeek.Monday, "09:07", "12:00"))];
        yield return ["empty start", Cmd(0, 30, H(DayOfWeek.Monday, "", "12:00"))];
        yield return ["null end", Cmd(0, 30, new WorkingHoursDto(DayOfWeek.Monday, "09:00", null!))];
        yield return ["garbage", Cmd(0, 30, H(DayOfWeek.Monday, "nine", "noon"))];
        yield return ["end before start", Cmd(0, 30, H(DayOfWeek.Monday, "12:00", "09:00"))];
        yield return ["end equals start", Cmd(0, 30, H(DayOfWeek.Monday, "09:00", "09:00"))];
        yield return ["shorter than one slot", Cmd(0, 60, H(DayOfWeek.Monday, "09:00", "09:30"))];
        yield return ["overlapping ranges", Cmd(0, 30, H(DayOfWeek.Monday, "09:00", "12:00"), H(DayOfWeek.Monday, "11:00", "13:00"))];
        yield return ["identical ranges", Cmd(0, 30, H(DayOfWeek.Monday, "09:00", "12:00"), H(DayOfWeek.Monday, "09:00", "12:00"))];
        yield return ["five ranges in a day", Cmd(0, 10,
            H(DayOfWeek.Monday, "06:00", "07:00"), H(DayOfWeek.Monday, "08:00", "09:00"), H(DayOfWeek.Monday, "10:00", "11:00"),
            H(DayOfWeek.Monday, "12:00", "13:00"), H(DayOfWeek.Monday, "14:00", "15:00"))];
        yield return ["too many ranges overall", Cmd(0, 10, Enumerable.Range(0, 29).Select(i => H((DayOfWeek)(i % 7), "09:00", "10:00")).ToArray())];
    }

    [Theory]
    [MemberData(nameof(InvalidSchedules))]
    public async Task Invalid_schedules_are_rejected_with_a_validation_error_and_nothing_is_saved(string why, UpdateScheduleCommand command)
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var svc = s.Get<IDoctorScheduleService>();

        await Assert.ThrowsAsync<RequestValidationException>(() => svc.UpdateScheduleAsync(Doc1, command, default));

        // Still on the clinic default: nothing was stored.
        Assert.False((await svc.GetScheduleAsync(Doc1, default)).IsCustom, why);
    }

    [Fact]
    public async Task Adjacent_ranges_and_the_same_hours_on_different_days_are_valid()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var view = await s.Get<IDoctorScheduleService>().UpdateScheduleAsync(Doc1, Cmd(0, 30,
            H(DayOfWeek.Monday, "09:00", "12:00"), H(DayOfWeek.Monday, "12:00", "13:00"), H(DayOfWeek.Tuesday, "09:00", "12:00")), default);
        Assert.Equal(3, view.Hours.Count);
    }

    // ------------------------------------------------------------------ the schedule drives booking

    [Fact]
    public async Task Booking_follows_the_doctors_own_schedule_not_the_clinic_default()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        await s.Get<IDoctorScheduleService>().UpdateScheduleAsync(Doc1, Cmd(0, 60, H(DayOfWeek.Tuesday, "13:00", "15:00")), default);
        var appointments = s.Get<IAppointmentService>();

        var (_, slots) = await appointments.GetAvailableSlotsAsync(1, Tuesday, default);
        Assert.Equal([Tuesday.ToDateTime(new TimeOnly(13, 0)), Tuesday.ToDateTime(new TimeOnly(14, 0))], slots);

        await Assert.ThrowsAsync<BusinessRuleException>(() => BookAsync(s, 1, Tuesday.ToDateTime(new TimeOnly(9, 0)))); // old default time
        await Assert.ThrowsAsync<BusinessRuleException>(() => BookAsync(s, 1, Tuesday.ToDateTime(new TimeOnly(13, 30)))); // between slots
        var booked = await BookAsync(s, 1, Tuesday.ToDateTime(new TimeOnly(14, 0)));
        Assert.StartsWith("APT-", booked.BookingReference);

        (_, slots) = await appointments.GetAvailableSlotsAsync(1, Tuesday, default);
        Assert.Equal([Tuesday.ToDateTime(new TimeOnly(13, 0))], slots); // the booked one is gone
    }

    [Fact]
    public async Task One_doctors_schedule_does_not_affect_another_doctor()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        await s.Get<IDoctorScheduleService>().UpdateScheduleAsync(Doc1, Cmd(0, 30), default);

        var (_, other) = await s.Get<IAppointmentService>().GetAvailableSlotsAsync(2, Tuesday, default);
        Assert.Equal(4, other.Count); // doctor 2 still has the default grid
    }

    // ------------------------------------------------------------------ never strand an existing booking

    [Fact]
    public async Task A_schedule_change_that_would_strand_a_booking_is_refused_and_lists_the_booking()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var booking = await BookAsync(s, 1, Tuesday.ToDateTime(new TimeOnly(9, 0)));
        var svc = s.Get<IDoctorScheduleService>();

        var ex = await Assert.ThrowsAsync<ScheduleConflictException>(
            () => svc.UpdateScheduleAsync(Doc1, Cmd(0, 30, H(DayOfWeek.Wednesday, "09:00", "12:00")), default));

        Assert.Equal("SCHEDULE_HAS_BOOKINGS", ex.Code);
        Assert.Equal(409, ex.StatusCode);
        var affected = Assert.Single(ex.Affected);
        Assert.Equal(booking.BookingReference, affected.Reference);
        Assert.False((await svc.GetScheduleAsync(Doc1, default)).IsCustom); // nothing changed
    }

    [Fact]
    public async Task A_change_that_still_covers_the_booking_is_allowed()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        await BookAsync(s, 1, Tuesday.ToDateTime(new TimeOnly(10, 30))); // a default-grid time

        var view = await s.Get<IDoctorScheduleService>().UpdateScheduleAsync(Doc1, Cmd(0, 30, H(DayOfWeek.Tuesday, "09:00", "11:00")), default);
        Assert.True(view.IsCustom);
    }

    [Fact]
    public async Task A_booking_that_does_not_fit_the_new_slot_length_counts_as_stranded()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        await BookAsync(s, 1, Tuesday.ToDateTime(new TimeOnly(10, 30))); // a default-grid time

        // 09:00-12:00 in 60-minute slots yields 09:00, 10:00, 11:00: 10:30 no longer exists.
        await Assert.ThrowsAsync<ScheduleConflictException>(
            () => s.Get<IDoctorScheduleService>().UpdateScheduleAsync(Doc1, Cmd(0, 60, H(DayOfWeek.Tuesday, "09:00", "12:00")), default));
    }

    [Fact]
    public async Task Cancelled_and_past_appointments_do_not_block_a_schedule_change()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var cancelled = await BookAsync(s, 1, Tuesday.ToDateTime(new TimeOnly(9, 0)));
        cancelled.Status = AppointmentStatus.Cancelled;
        s.Db.Appointments.Add(new Appointment
        {
            BookingReference = "APT-PAST0001", UserId = "p", DoctorId = 1, Reason = "old",
            StartTime = new DateTime(2026, 12, 10, 9, 0, 0), // before the fixed "now"
        });
        await s.Db.SaveChangesAsync();

        var view = await s.Get<IDoctorScheduleService>().UpdateScheduleAsync(Doc1, Cmd(0, 30, H(DayOfWeek.Friday, "09:00", "10:00")), default);
        Assert.True(view.IsCustom);
    }

    [Fact]
    public async Task The_conflict_message_counts_the_bookings_and_the_list_is_capped()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        // 25 bookings on one doctor, spread over distinct users to stay under the per-user limit.
        var day = Tuesday;
        var n = 0;
        while (n < 25)
        {
            if (day.DayOfWeek is not (DayOfWeek.Saturday or DayOfWeek.Sunday))
                foreach (var t in new[] { "09:00", "10:30", "14:00", "16:30" })
                    if (n++ < 25) await BookAsync(s, 1, day.ToDateTime(TimeOnly.Parse(t)), $"patient-{n}");
            day = day.AddDays(1);
        }

        var ex = await Assert.ThrowsAsync<ScheduleConflictException>(
            () => s.Get<IDoctorScheduleService>().UpdateScheduleAsync(Doc1, Cmd(0, 30), default));
        Assert.Contains("25 booked appointments", ex.Message);
        Assert.Equal(20, ex.Affected.Count);
    }

    // ------------------------------------------------------------------ time off

    [Fact]
    public async Task Days_off_are_listed_block_booking_and_can_be_removed()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var svc = s.Get<IDoctorScheduleService>();
        var appointments = s.Get<IAppointmentService>();

        var off = await svc.AddTimeOffAsync(Doc1, Tuesday, Tuesday.AddDays(1), "  Conference\u0007 ", default);
        Assert.Equal("Conference", off.Note); // trimmed, control characters removed

        var view = await svc.GetScheduleAsync(Doc1, default);
        Assert.Equal(off.Id, Assert.Single(view.TimeOff).Id);
        Assert.Empty((await appointments.GetAvailableSlotsAsync(1, Tuesday, default)).Slots);
        await Assert.ThrowsAsync<BusinessRuleException>(() => BookAsync(s, 1, Tuesday.ToDateTime(new TimeOnly(9, 0))));
        Assert.NotEmpty((await appointments.GetAvailableSlotsAsync(1, Tuesday.AddDays(2), default)).Slots); // Thursday is open

        await svc.RemoveTimeOffAsync(Doc1, off.Id, default);
        Assert.Empty((await svc.GetScheduleAsync(Doc1, default)).TimeOff);
        Assert.NotEmpty((await appointments.GetAvailableSlotsAsync(1, Tuesday, default)).Slots);
    }

    [Fact]
    public async Task Overlapping_days_off_are_rejected_but_adjacent_ranges_are_fine()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var svc = s.Get<IDoctorScheduleService>();
        await svc.AddTimeOffAsync(Doc1, Tuesday, Tuesday.AddDays(2), null, default);

        var ex = await Assert.ThrowsAsync<ConflictException>(() => svc.AddTimeOffAsync(Doc1, Tuesday.AddDays(2), Tuesday.AddDays(4), null, default));
        Assert.Equal("TIME_OFF_OVERLAP", ex.Code);
        await svc.AddTimeOffAsync(Doc1, Tuesday.AddDays(3), Tuesday.AddDays(4), null, default);
        Assert.Equal(2, (await svc.GetScheduleAsync(Doc1, default)).TimeOff.Count);
    }

    [Fact]
    public async Task Invalid_days_off_are_rejected()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var svc = s.Get<IDoctorScheduleService>();
        var today = new DateOnly(2026, 12, 14);

        await Assert.ThrowsAsync<RequestValidationException>(() => svc.AddTimeOffAsync(Doc1, today.AddDays(-1), today, null, default)); // past
        await Assert.ThrowsAsync<RequestValidationException>(() => svc.AddTimeOffAsync(Doc1, default, default, null, default));          // missing dates
        await Assert.ThrowsAsync<RequestValidationException>(() => svc.AddTimeOffAsync(Doc1, today.AddDays(5), today.AddDays(4), null, default)); // end before start
        await Assert.ThrowsAsync<RequestValidationException>(() => svc.AddTimeOffAsync(Doc1, today, today.AddDays(90), null, default));  // 91 days
        await Assert.ThrowsAsync<RequestValidationException>(() => svc.AddTimeOffAsync(Doc1, today.AddDays(400), today.AddDays(401), null, default)); // too far ahead
        await Assert.ThrowsAsync<RequestValidationException>(() => svc.AddTimeOffAsync(Doc1, today, today, new string('x', 201), default)); // long note
        Assert.Empty((await svc.GetScheduleAsync(Doc1, default)).TimeOff);

        await svc.AddTimeOffAsync(Doc1, today, today.AddDays(89), new string('x', 200), default); // exactly at the limits is fine
    }

    [Fact]
    public async Task The_number_of_upcoming_days_off_periods_is_limited()
    {
        using var host = new TestHost(new Dictionary<string, string?> { ["Clinic:MaxTimeOffEntries"] = "2" });
        using var s = host.NewScope();
        var svc = s.Get<IDoctorScheduleService>();
        await svc.AddTimeOffAsync(Doc1, Tuesday, Tuesday, null, default);
        await svc.AddTimeOffAsync(Doc1, Tuesday.AddDays(7), Tuesday.AddDays(7), null, default);

        await Assert.ThrowsAsync<BusinessRuleException>(() => svc.AddTimeOffAsync(Doc1, Tuesday.AddDays(14), Tuesday.AddDays(14), null, default));
    }

    [Fact]
    public async Task Days_off_that_cover_an_existing_booking_are_refused()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var booking = await BookAsync(s, 1, Tuesday.ToDateTime(new TimeOnly(14, 0)));
        var svc = s.Get<IDoctorScheduleService>();

        var ex = await Assert.ThrowsAsync<ScheduleConflictException>(() => svc.AddTimeOffAsync(Doc1, Tuesday, Tuesday, null, default));
        Assert.Equal(booking.BookingReference, Assert.Single(ex.Affected).Reference);
        Assert.Empty((await svc.GetScheduleAsync(Doc1, default)).TimeOff);
    }

    [Fact]
    public async Task A_new_schedule_is_checked_against_existing_days_off_when_finding_stranded_bookings()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var svc = s.Get<IDoctorScheduleService>();
        // Wednesday is already a day off, so a Wednesday-only schedule offers nothing there and the Tuesday booking is stranded either way.
        await BookAsync(s, 1, Tuesday.ToDateTime(new TimeOnly(9, 0)));
        await svc.AddTimeOffAsync(Doc1, Tuesday.AddDays(1), Tuesday.AddDays(1), null, default);

        await Assert.ThrowsAsync<ScheduleConflictException>(() => svc.UpdateScheduleAsync(Doc1, Cmd(0, 30, H(DayOfWeek.Wednesday, "09:00", "12:00")), default));
    }

    [Fact]
    public async Task A_doctor_cannot_remove_another_doctors_days_off_or_a_missing_one()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var svc = s.Get<IDoctorScheduleService>();
        var mine = await svc.AddTimeOffAsync(Doc1, Tuesday, Tuesday, null, default);

        await Assert.ThrowsAsync<NotFoundException>(() => svc.RemoveTimeOffAsync(Doc2, mine.Id, default)); // someone else's id looks missing
        await Assert.ThrowsAsync<NotFoundException>(() => svc.RemoveTimeOffAsync(Doc1, 99999, default));
        Assert.Single((await svc.GetScheduleAsync(Doc1, default)).TimeOff); // still there

        await svc.RemoveTimeOffAsync(Doc1, mine.Id, default);
        await Assert.ThrowsAsync<NotFoundException>(() => svc.RemoveTimeOffAsync(Doc1, mine.Id, default)); // second removal
    }

    // ------------------------------------------------------------------ doctor's own appointments

    [Fact]
    public async Task A_doctor_sees_only_their_own_upcoming_confirmed_bookings_without_patient_identity()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var mine = await BookAsync(s, 1, Tuesday.ToDateTime(new TimeOnly(9, 0)), "patient-secret-id");
        await BookAsync(s, 2, Tuesday.ToDateTime(new TimeOnly(9, 0)), "someone-else");
        var cancelled = await BookAsync(s, 1, Tuesday.ToDateTime(new TimeOnly(10, 30)), "patient-2");
        cancelled.Status = AppointmentStatus.Cancelled;
        await s.Db.SaveChangesAsync();

        var list = await s.Get<IDoctorScheduleService>().ListUpcomingAppointmentsAsync(Doc1, default);

        var only = Assert.Single(list);
        Assert.Equal(mine.BookingReference, only.Reference);
        Assert.DoesNotContain(typeof(DoctorAppointmentView).GetProperties(), p => p.Name.Contains("User", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task Dev_account_lookup_finds_demo_doctors_and_rejects_unknown_ones()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var svc = s.Get<IDoctorScheduleService>();

        var (userId, name) = await svc.GetDevAccountAsync(3, default);
        Assert.Equal("dev-doctor-3", userId);
        Assert.Equal("Dr. Lena Fischer", name);
        await Assert.ThrowsAsync<NotFoundException>(() => svc.GetDevAccountAsync(9999, default));
    }

    // ------------------------------------------------------------------ the per-doctor lock

    [Fact]
    public async Task Booking_waits_for_the_doctor_lock_so_it_cannot_slip_between_a_schedule_check_and_save()
    {
        using var host = new TestHost();
        using var s = host.NewScope();
        var locks = s.Get<IDoctorLock>();

        var gate = await locks.AcquireAsync(1, default); // a schedule change is "in progress" for doctor 1
        var booking = BookAsync(s, 1, Tuesday.ToDateTime(new TimeOnly(9, 0)));
        await Task.Delay(300);
        Assert.False(booking.IsCompleted); // blocked behind the lock

        await gate.DisposeAsync();
        var done = await booking.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.StartsWith("APT-", done.BookingReference);
    }

    [Fact]
    public async Task The_doctor_lock_is_per_doctor_and_safe_to_release_twice()
    {
        var locks = new InProcessDoctorLock();
        var first = await locks.AcquireAsync(1, default);

        var other = await locks.AcquireAsync(2, default).WaitAsync(TimeSpan.FromSeconds(2)); // a different doctor is not blocked
        await other.DisposeAsync();

        using var cts = new CancellationTokenSource(150);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => locks.AcquireAsync(1, cts.Token)); // same doctor waits

        await first.DisposeAsync();
        await first.DisposeAsync(); // double release must not let a second holder in
        var again = await locks.AcquireAsync(1, default).WaitAsync(TimeSpan.FromSeconds(2));
        using var cts2 = new CancellationTokenSource(150);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => locks.AcquireAsync(1, cts2.Token));
        await again.DisposeAsync();
    }
}
