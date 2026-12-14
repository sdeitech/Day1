using BookingAgent.Application.Common;
using BookingAgent.Application.Contracts;
using BookingAgent.Application.Services;
using BookingAgent.Domain.Enums;
using BookingAgent.Infrastructure.Services;
using BookingAgent.Application.Abstractions;
using BookingAgent.Tests.Support;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace BookingAgent.Tests;

public class ConfirmationGateTests
{
    private static async Task<Guid> PrepareAsync(Harness h, UserContext u, Guid doc, DateTime start, string session = "s1")
    {
        await using var s = h.Scope();
        var r = await s.ServiceProvider.GetRequiredService<ActionService>()
            .PrepareBookAppointmentAsync(u, session, new BookAppointmentPayload(doc, start, null, "Alice Demo", null), default);
        r.IsSuccess.Should().BeTrue(r.Error?.Message);
        return r.Value!.Id;
    }

    [Fact]
    public async Task Execute_without_user_confirmation_is_refused_and_nothing_is_created()
    {
        await using var h = await Harness.CreateAsync();
        var id = await PrepareAsync(h, h.Alice, await h.DoctorIdAsync("DENTAL"), h.Local(h.Tuesday, 16));
        await using var s = h.Scope();
        var r = await s.ServiceProvider.GetRequiredService<ActionService>().ExecuteAsync(h.Alice, id, default);
        r.Error!.Code.Should().Be(ErrorCodes.NotConfirmed);
        (await h.WithDb(db => db.Appointments.CountAsync())).Should().Be(0);
    }

    [Fact]
    public async Task Another_user_cannot_confirm_or_execute_someone_elses_action()
    {
        await using var h = await Harness.CreateAsync();
        var id = await PrepareAsync(h, h.Alice, await h.DoctorIdAsync("DENTAL"), h.Local(h.Tuesday, 16));
        await using var s = h.Scope();
        var a = s.ServiceProvider.GetRequiredService<ActionService>();
        (await a.ConfirmAsync(h.Bob, id, true, default)).Error!.Code.Should().Be(ErrorCodes.NotFound);
        (await a.ExecuteAsync(h.Bob, id, default)).Error!.Code.Should().Be(ErrorCodes.NotFound);
        (await a.ConfirmAsync(h.Staff, id, true, default)).Error!.Code.Should().Be(ErrorCodes.NotFound); // even staff: confirmation is personal
    }

    [Fact]
    public async Task Rejected_action_cannot_be_executed()
    {
        await using var h = await Harness.CreateAsync();
        var id = await PrepareAsync(h, h.Alice, await h.DoctorIdAsync("DENTAL"), h.Local(h.Tuesday, 16));
        await using var s = h.Scope();
        var a = s.ServiceProvider.GetRequiredService<ActionService>();
        await a.ConfirmAsync(h.Alice, id, false, default);
        (await a.ExecuteAsync(h.Alice, id, default)).Error!.Code.Should().Be(ErrorCodes.NotConfirmed);
    }

    [Fact]
    public async Task Execute_is_idempotent_and_books_once()
    {
        await using var h = await Harness.CreateAsync();
        var id = await PrepareAsync(h, h.Alice, await h.DoctorIdAsync("DENTAL"), h.Local(h.Tuesday, 16));
        await using var s = h.Scope();
        var a = s.ServiceProvider.GetRequiredService<ActionService>();
        await a.ConfirmAsync(h.Alice, id, true, default);
        var r1 = await a.ExecuteAsync(h.Alice, id, default);
        var r2 = await a.ExecuteAsync(h.Alice, id, default);
        r2.Value!.Reference.Should().Be(r1.Value!.Reference);
        (await h.WithDb(db => db.Appointments.CountAsync())).Should().Be(1);
    }

    [Fact]
    public async Task Expired_action_cannot_be_confirmed_or_executed()
    {
        await using var h = await Harness.CreateAsync();
        var id = await PrepareAsync(h, h.Alice, await h.DoctorIdAsync("DENTAL"), h.Local(h.Tuesday, 16));
        h.Clock.UtcNow = h.Clock.UtcNow.AddMinutes(20);
        await using var s = h.Scope();
        (await s.ServiceProvider.GetRequiredService<ActionService>().ConfirmAsync(h.Alice, id, true, default)).Error!.Code.Should().Be(ErrorCodes.Expired);
    }

    [Fact]
    public async Task New_proposal_supersedes_the_old_one_when_user_changes_their_mind()
    {
        await using var h = await Harness.CreateAsync();
        var doc = await h.DoctorIdAsync("DENTAL");
        var first = await PrepareAsync(h, h.Alice, doc, h.Local(h.Tuesday, 16));
        var second = await PrepareAsync(h, h.Alice, doc, h.Local(h.Tuesday, 17));
        await using var s = h.Scope();
        var a = s.ServiceProvider.GetRequiredService<ActionService>();
        (await a.ConfirmAsync(h.Alice, first, true, default)).Error!.Code.Should().Be(ErrorCodes.Expired);
        (await a.ConfirmAsync(h.Alice, second, true, default)).IsSuccess.Should().BeTrue();
    }

    [Fact]
    public async Task State_changed_between_prepare_and_execute_is_revalidated()
    {
        await using var h = await Harness.CreateAsync();
        var doc = await h.DoctorIdAsync("DENTAL");
        var start = h.Local(h.Tuesday, 16);
        var aliceAction = await PrepareAsync(h, h.Alice, doc, start);
        // Bob books the same slot directly in the meantime.
        await using (var s0 = h.Scope())
            (await s0.ServiceProvider.GetRequiredService<AppointmentService>().BookAsync(h.Bob, new AppointmentRequest(doc, start, null, "Bob Other", null), null, default)).IsSuccess.Should().BeTrue();

        await using var s = h.Scope();
        var a = s.ServiceProvider.GetRequiredService<ActionService>();
        await a.ConfirmAsync(h.Alice, aliceAction, true, default);
        var r = await a.ExecuteAsync(h.Alice, aliceAction, default);
        r.IsSuccess.Should().BeFalse();
        r.Error!.Issues.Should().Contain(i => i.Code == "DOCTOR_UNAVAILABLE");
        (await h.WithDb(db => db.Appointments.CountAsync())).Should().Be(1);
    }

    [Fact]
    public async Task Users_cannot_read_or_change_other_users_appointments()
    {
        await using var h = await Harness.CreateAsync();
        var id = await PrepareAsync(h, h.Alice, await h.DoctorIdAsync("DENTAL"), h.Local(h.Tuesday, 16));
        await using var s = h.Scope();
        var a = s.ServiceProvider.GetRequiredService<ActionService>();
        await a.ConfirmAsync(h.Alice, id, true, default);
        var appt = (AppointmentDto)(await a.ExecuteAsync(h.Alice, id, default)).Value!.Details!;

        var svc = s.ServiceProvider.GetRequiredService<AppointmentService>();
        (await svc.GetAsync(h.Bob, appt.Id, default)).Error!.Code.Should().Be(ErrorCodes.NotFound);
        (await svc.CancelAsync(h.Bob, appt.Id, default)).Error!.Code.Should().Be(ErrorCodes.NotFound);
        (await svc.RescheduleAsync(h.Bob, appt.Id, new RescheduleRequest(h.Local(h.Tuesday, 17)), default)).Error!.Code.Should().Be(ErrorCodes.NotFound);
        (await svc.ListAsync(h.Bob, false, true, default)).Should().BeEmpty(); // all=true ignored for customers
        (await svc.ListAsync(h.Staff, false, true, default)).Should().HaveCount(1);
        (await a.PrepareCancelAppointmentAsync(h.Bob, "x", new CancelAppointmentPayload(appt.Id), default)).Error!.Code.Should().Be(ErrorCodes.NotFound);
    }
}

public class MiscTests
{
    [Theory]
    [InlineData("call me on +1 (555) 010-0100 please", "[phone]")]
    [InlineData("my mail is jane.doe@example.com ok", "[email]")]
    public void Pii_is_redacted_from_stored_chat(string input, string expected) =>
        PiiRedactor.Redact(input).Should().Contain(expected).And.NotContain("jane.doe@").And.NotContain("555");

    [Theory]
    [InlineData("dentist", "DENTAL")]
    [InlineData("Cardiologist", "CARDIOLOGY")]
    [InlineData("general physician", "GENERAL")]
    public void Specialty_synonyms_are_normalized(string input, string code) => SpecialtyCatalog.Normalize(input).Should().Be(code);

    [Fact]
    public async Task Llm_or_agent_timeout_returns_degraded_response_not_exception()
    {
        var handler = new DelegatingStub(_ => throw new TaskCanceledException("timeout"));
        var client = new AgentHttpClient(new HttpClient(handler) { BaseAddress = new Uri("http://agent") }, NullLogger<AgentHttpClient>.Instance);
        var r = await client.ChatAsync(new AgentChatRequest("s", "hi", null, null, "t", "UTC", new AgentProfile("A", null, null, null), false, null), default);
        r.Degraded.Should().BeTrue();
        r.Reply.Should().Contain("Nothing has been booked");
    }

    [Fact]
    public async Task Agent_5xx_returns_degraded_response()
    {
        var client = new AgentHttpClient(new HttpClient(new DelegatingStub(_ => new HttpResponseMessage(System.Net.HttpStatusCode.BadGateway))) { BaseAddress = new Uri("http://agent") }, NullLogger<AgentHttpClient>.Instance);
        (await client.ChatAsync(new AgentChatRequest("s", "hi", null, null, "t", "UTC", new AgentProfile("A", null, null, null), false, null), default)).Degraded.Should().BeTrue();
    }

    private sealed class DelegatingStub : HttpMessageHandler
    {
        private readonly Func<HttpRequestMessage, HttpResponseMessage> _f;
        public DelegatingStub(Func<HttpRequestMessage, HttpResponseMessage> f) => _f = f;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken ct) => Task.FromResult(_f(r));
    }
}
