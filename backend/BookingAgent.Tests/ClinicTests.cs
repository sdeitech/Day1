using BookingAgent.Application.Common;
using BookingAgent.Application.Contracts;
using BookingAgent.Application.Services;
using BookingAgent.Domain.Enums;
using BookingAgent.Tests.Support;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace BookingAgent.Tests;

public class ClinicTests
{
    private static async Task<Result<ActionResultDto>> BookViaAgentFlow(Harness h, UserContext user, Guid doctor, DateTime start, string name = "Alice Demo")
    {
        await using var s = h.Scope();
        var actions = s.ServiceProvider.GetRequiredService<ActionService>();
        var prep = await actions.PrepareBookAppointmentAsync(user, "s1", new BookAppointmentPayload(doctor, start, "CONSULTATION", name, "+1 555 010 0100"), default);
        if (!prep.IsSuccess) return Result<ActionResultDto>.From(prep.Error!);
        (await actions.ConfirmAsync(user, prep.Value!.Id, true, default)).IsSuccess.Should().BeTrue();
        return await actions.ExecuteAsync(user, prep.Value.Id, default);
    }

    [Fact]
    public async Task Complete_clinic_booking_returns_real_reference_and_persists()
    {
        await using var h = await Harness.CreateAsync();
        var doc = await h.DoctorIdAsync("DENTAL");
        var r = await BookViaAgentFlow(h, h.Alice, doc, h.Local(h.Tuesday, 16, 0));

        r.IsSuccess.Should().BeTrue(r.Error?.Message);
        r.Value!.Reference.Should().StartWith("APT-");
        var count = await h.WithDb(db => db.Appointments.CountAsync(a => a.Reference == r.Value.Reference && a.UserId == h.Alice.UserId));
        count.Should().Be(1);
    }

    [Fact]
    public async Task Search_slots_for_dentist_tomorrow_after_4pm_only_returns_future_matching_slots()
    {
        await using var h = await Harness.CreateAsync();
        await using var s = h.Scope();
        var svc = s.ServiceProvider.GetRequiredService<AvailabilityService>();
        var r = await svc.GetSlotsAsync("dentist", null, h.Tuesday, new SlotFilter(After: new TimeOnly(16, 0)), 20, default);

        r.IsSuccess.Should().BeTrue();
        r.Value!.Slots.Should().NotBeEmpty();
        r.Value.Slots.Should().OnlyContain(x => TimeZones.ToLocal(x.StartUtc, TimeZones.Find(Harness.Tz)).Hour >= 16);
        r.Value.Slots.Should().OnlyContain(x => x.Specialty == "DENTAL");
    }

    [Fact]
    public async Task Incomplete_booking_is_rejected_with_field_issues()
    {
        await using var h = await Harness.CreateAsync();
        var doc = await h.DoctorIdAsync("DENTAL");
        var r = await BookViaAgentFlow(h, h.Alice, doc, h.Local(h.Tuesday, 16), name: "");
        r.IsSuccess.Should().BeFalse();
        r.Error!.Issues.Should().Contain(i => i.Field == "patientName");
    }

    [Fact]
    public async Task Past_or_too_soon_dates_are_rejected_by_deterministic_validation()
    {
        await using var h = await Harness.CreateAsync();
        var doc = await h.DoctorIdAsync("DENTAL");
        var r = await BookViaAgentFlow(h, h.Alice, doc, h.Local(new DateOnly(2030, 1, 10), 10));
        r.IsSuccess.Should().BeFalse();
        r.Error!.Issues.Should().Contain(i => i.Code == "PAST_DATE");
    }

    [Fact]
    public async Task Times_outside_doctor_schedule_are_rejected()
    {
        await using var h = await Harness.CreateAsync();
        var doc = await h.DoctorIdAsync("DENTAL");
        (await BookViaAgentFlow(h, h.Alice, doc, h.Local(h.Tuesday, 7, 0))).Error!.Issues.Should().Contain(i => i.Code == "OUTSIDE_HOURS");
        (await BookViaAgentFlow(h, h.Alice, doc, h.Local(h.Tuesday, 13, 0))).Error!.Issues.Should().Contain(i => i.Code == "NOT_A_SLOT");
        (await BookViaAgentFlow(h, h.Alice, doc, h.Local(h.Tuesday, 10, 10))).Error!.Issues.Should().Contain(i => i.Code == "NOT_A_SLOT");
        var sunday = new DateOnly(2030, 1, 20);
        (await BookViaAgentFlow(h, h.Alice, doc, h.Local(sunday, 10, 0))).Error!.Issues.Should().Contain(i => i.Code == "NOT_A_SLOT");
    }

    [Fact]
    public async Task Unavailable_doctor_cannot_be_booked_and_slot_disappears_from_availability()
    {
        await using var h = await Harness.CreateAsync();
        var doc = await h.DoctorIdAsync("DENTAL");
        var start = h.Local(h.Tuesday, 16);
        (await BookViaAgentFlow(h, h.Alice, doc, start)).IsSuccess.Should().BeTrue();

        var second = await BookViaAgentFlow(h, h.Bob, doc, start, "Bob Other");
        second.IsSuccess.Should().BeFalse();
        second.Error!.Issues.Should().Contain(i => i.Code == "DOCTOR_UNAVAILABLE");

        await using var s = h.Scope();
        var slots = await s.ServiceProvider.GetRequiredService<AvailabilityService>().GetSlotsAsync(null, doc, h.Tuesday, new SlotFilter(), 100, default);
        slots.Value!.Slots.Should().NotContain(x => x.StartUtc == start);
    }

    [Fact]
    public async Task Duplicate_overlapping_appointment_for_same_user_is_rejected()
    {
        await using var h = await Harness.CreateAsync();
        var d1 = await h.DoctorIdAsync("DENTAL", 0);
        var d2 = await h.DoctorIdAsync("DENTAL", 1);
        var start = h.Local(h.Tuesday, 16);
        (await BookViaAgentFlow(h, h.Alice, d1, start)).IsSuccess.Should().BeTrue();
        var dup = await BookViaAgentFlow(h, h.Alice, d2, start);
        dup.IsSuccess.Should().BeFalse();
        dup.Error!.Issues.Should().Contain(i => i.Code == "DUPLICATE_APPOINTMENT");
    }

    [Fact]
    public async Task Reschedule_moves_appointment_and_frees_old_slot()
    {
        await using var h = await Harness.CreateAsync();
        var doc = await h.DoctorIdAsync("DENTAL");
        var oldStart = h.Local(h.Tuesday, 16); var newStart = h.Local(h.Tuesday, 17);
        var booked = await BookViaAgentFlow(h, h.Alice, doc, oldStart);
        var appt = (AppointmentDto)booked.Value!.Details!;

        await using var s = h.Scope();
        var actions = s.ServiceProvider.GetRequiredService<ActionService>();
        var prep = await actions.PrepareRescheduleAsync(h.Alice, "s1", new ReschedulePayload(appt.Id, newStart), default);
        prep.IsSuccess.Should().BeTrue(prep.Error?.Message);
        await actions.ConfirmAsync(h.Alice, prep.Value!.Id, true, default);
        var exec = await actions.ExecuteAsync(h.Alice, prep.Value.Id, default);
        exec.IsSuccess.Should().BeTrue(exec.Error?.Message);

        var row = await h.WithDb(db => db.Appointments.AsNoTracking().FirstAsync(a => a.Id == appt.Id));
        row.StartUtc.Should().Be(newStart);
        (await BookViaAgentFlow(h, h.Bob, doc, oldStart, "Bob Other")).IsSuccess.Should().BeTrue();
    }

    [Fact]
    public async Task Cancel_appointment_inside_cutoff_window_is_refused()
    {
        await using var h = await Harness.CreateAsync();
        var doc = await h.DoctorIdAsync("DENTAL");
        h.Clock.UtcNow = h.Local(h.Tuesday, 14, 30);   // 1.5h before a 16:00 appointment
        var booked = await BookViaAgentFlow(h, h.Alice, doc, h.Local(h.Tuesday, 16));
        var appt = (AppointmentDto)booked.Value!.Details!;
        await using var s = h.Scope();
        var r = await s.ServiceProvider.GetRequiredService<AppointmentService>().CancelAsync(h.Alice, appt.Id, default);
        r.IsSuccess.Should().BeFalse();
        r.Error!.Code.Should().Be(ErrorCodes.Conflict);
    }

    [Fact]
    public async Task Cancel_appointment_then_cancel_again_is_idempotent()
    {
        await using var h = await Harness.CreateAsync();
        var doc = await h.DoctorIdAsync("DENTAL");
        var appt = (AppointmentDto)(await BookViaAgentFlow(h, h.Alice, doc, h.Local(h.Tuesday, 16))).Value!.Details!;
        await using var s = h.Scope();
        var svc = s.ServiceProvider.GetRequiredService<AppointmentService>();
        (await svc.CancelAsync(h.Alice, appt.Id, default)).Value!.Status.Should().Be("CANCELLED");
        (await svc.CancelAsync(h.Alice, appt.Id, default)).IsSuccess.Should().BeTrue();
    }

    [Fact]
    public async Task Concurrent_bookings_of_the_same_slot_allow_exactly_one_winner()
    {
        await using var h = await Harness.CreateAsync();
        var doc = await h.DoctorIdAsync("DENTAL");
        var start = h.Local(h.Tuesday, 16);
        var users = new[] { h.Alice, h.Bob, h.Staff };

        var tasks = Enumerable.Range(0, 9).Select(i => Task.Run(async () =>
        {
            try { return (await BookViaAgentFlow(h, users[i % 3], doc, start, $"Patient {(char)('A' + i)}")).IsSuccess; }
            catch { return false; } // lock contention surfaces as exception on SQLite: still "not booked"
        })).ToArray();
        var results = await Task.WhenAll(tasks);

        var rows = await h.WithDb(db => db.Appointments.CountAsync(a => a.DoctorId == doc && a.StartUtc == start && a.Status == AppointmentStatus.Scheduled));
        rows.Should().Be(1, "the unique index is the final arbiter");
        results.Count(x => x).Should().BeLessThanOrEqualTo(1);
    }

    [Fact]
    public async Task Rest_booking_supports_idempotency_key()
    {
        await using var h = await Harness.CreateAsync();
        var doc = await h.DoctorIdAsync("GENERAL");
        var req = new AppointmentRequest(doc, h.Local(h.Tuesday, 10), null, "Alice Demo", null);
        await using var s = h.Scope();
        var svc = s.ServiceProvider.GetRequiredService<AppointmentService>();
        var a = await svc.BookAsync(h.Alice, req, "key-1", default);
        var b = await svc.BookAsync(h.Alice, req, "key-1", default);
        a.IsSuccess.Should().BeTrue(a.Error?.Message); b.IsSuccess.Should().BeTrue();
        b.Value!.Id.Should().Be(a.Value!.Id);
        (await svc.BookAsync(h.Alice, req with { PatientName = "Someone Else" }, "key-1", default)).Error!.Code.Should().Be(ErrorCodes.Conflict);
        (await h.WithDb(db => db.Appointments.CountAsync(x => x.UserId == h.Alice.UserId))).Should().Be(1);
    }
}
