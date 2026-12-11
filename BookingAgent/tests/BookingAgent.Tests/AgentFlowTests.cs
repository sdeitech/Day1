using BookingAgent.Core.Agent;
using BookingAgent.Core.Common;
using BookingAgent.Core.Domain;
using BookingAgent.Core.Services;
using Microsoft.EntityFrameworkCore;

namespace BookingAgent.Tests;

public class AgentFlowTests
{
    private const string Alice = "dev-alice";
    private const string Bob = "dev-bob";

    private static object Book(string time = TestHost.Tomorrow9am, int doctorId = 1)
        => new { doctor_id = doctorId, start_time = time, reason = "Chest check-up" };

    private static object Order(int bouquetId = 1, string date = "2026-12-15")
        => new { bouquet_id = bouquetId, recipient_name = "Sara", delivery_address = "12 Palm Street", delivery_date = date, card_message = "Happy birthday" };

    private static async Task<(Guid ConversationId, AgentReply Reply)> StartAndSend(
        TestHost host, string userId, string text)
    {
        using var scope = host.NewScope();
        var id = await scope.Agent.StartConversationAsync(userId, default);
        var reply = await scope.Agent.SendMessageAsync(userId, id, text, default);
        return (id, reply);
    }

    // ----------------------------------------------------------------- happy path + approval gate

    [Fact]
    public async Task Booking_is_only_requested_until_the_user_approves()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "book_appointment", Book()));

        var (convId, reply) = await StartAndSend(host, Alice, "Book Dr Rahman tomorrow 9am");

        Assert.NotNull(reply.PendingAction);
        Assert.Equal("Confirm appointment", reply.PendingAction!.Title);
        using (var scope = host.NewScope())
            Assert.Empty(await scope.Db.Appointments.ToListAsync()); // nothing booked yet

        host.Ai.Enqueue(FakeAi.Text("Your appointment is booked."));
        using (var scope = host.NewScope())
        {
            var done = await scope.Agent.ResolveActionAsync(Alice, convId, reply.PendingAction.Id, approve: true, default);
            Assert.Equal("Your appointment is booked.", done.Text);
        }

        using var verify = host.NewScope();
        var appt = Assert.Single(await verify.Db.Appointments.ToListAsync());
        Assert.Equal(Alice, appt.UserId);
        Assert.Equal(new DateTime(2026, 12, 15, 9, 0, 0), appt.StartTime);
        Assert.False(host.Ai.LastToolResult().IsError);
    }

    [Fact]
    public async Task Declining_books_nothing_and_tells_the_model()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "book_appointment", Book()));
        var (convId, reply) = await StartAndSend(host, Alice, "Book it");

        host.Ai.Enqueue(FakeAi.Text("OK, cancelled."));
        using (var scope = host.NewScope())
            await scope.Agent.ResolveActionAsync(Alice, convId, reply.PendingAction!.Id, approve: false, default);

        using var verify = host.NewScope();
        Assert.Empty(await verify.Db.Appointments.ToListAsync());
        Assert.Contains("DECLINED_BY_USER", host.Ai.LastToolResult().Text);
    }

    [Fact]
    public async Task Read_tools_run_immediately_and_loop_back_to_the_model()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "search_doctors", new { specialty = "cardiology" }))
               .Enqueue(FakeAi.Text("Two cardiologists found."));

        var (_, reply) = await StartAndSend(host, Alice, "Find a cardiologist");

        Assert.Equal("Two cardiologists found.", reply.Text);
        Assert.Null(reply.PendingAction);
        Assert.Contains("Dr. Amina Rahman", host.Ai.LastToolResult().Text);
        Assert.Single(reply.Steps);
    }

    // ----------------------------------------------------------------- duplicates / concurrency

    [Fact]
    public async Task Approving_twice_is_rejected_and_books_once()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "book_appointment", Book()));
        var (convId, reply) = await StartAndSend(host, Alice, "Book it");
        host.Ai.Enqueue(FakeAi.Text("Booked."));

        using (var scope = host.NewScope())
            await scope.Agent.ResolveActionAsync(Alice, convId, reply.PendingAction!.Id, true, default);

        using (var scope = host.NewScope())
        {
            var ex = await Assert.ThrowsAsync<ConflictException>(
                () => scope.Agent.ResolveActionAsync(Alice, convId, reply.PendingAction.Id, true, default));
            Assert.Equal("ACTION_ALREADY_RESOLVED", ex.Code);
        }

        using var verify = host.NewScope();
        Assert.Single(await verify.Db.Appointments.ToListAsync());
    }

    [Fact]
    public async Task Slot_taken_by_someone_else_before_approval_fails_cleanly()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "book_appointment", Book()));
        var (convId, reply) = await StartAndSend(host, Alice, "Book it");

        using (var scope = host.NewScope()) // Bob grabs the slot while Alice's card is on screen
            await scope.Get<IAppointmentService>().BookAsync(Bob, 1, new DateTime(2026, 12, 15, 9, 0, 0), "x", default);

        host.Ai.Enqueue(FakeAi.Text("Sorry, that slot was just taken."));
        using (var scope = host.NewScope())
            await scope.Agent.ResolveActionAsync(Alice, convId, reply.PendingAction!.Id, true, default);

        Assert.True(host.Ai.LastToolResult().IsError);
        using var verify = host.NewScope();
        var only = Assert.Single(await verify.Db.Appointments.ToListAsync());
        Assert.Equal(Bob, only.UserId);
    }

    [Fact]
    public async Task Unique_index_rejects_a_second_booking_of_the_same_slot()
    {
        using var host = new TestHost();
        using var scope = host.NewScope();
        var service = scope.Get<IAppointmentService>();
        var start = new DateTime(2026, 12, 15, 9, 0, 0);

        await service.BookAsync(Alice, 1, start, "a", default);
        await Assert.ThrowsAsync<BusinessRuleException>(() => service.BookAsync(Bob, 1, start, "b", default));
    }

    [Fact]
    public async Task Identical_flower_order_is_not_placed_twice()
    {
        using var host = new TestHost();
        using var scope = host.NewScope();
        var flowers = scope.Get<IFlowerService>();
        var date = new DateOnly(2026, 12, 15);

        var (first, created1) = await flowers.PlaceOrderAsync(Alice, 1, "Sara", "12 Palm Street", date, "", 52.50m, default);
        var (second, created2) = await flowers.PlaceOrderAsync(Alice, 1, "Sara", "12 Palm Street", date, "", 52.50m, default);

        Assert.True(created1);
        Assert.False(created2);
        Assert.Equal(first.OrderReference, second.OrderReference);
        Assert.Single(await scope.Db.FlowerOrders.ToListAsync());
    }

    // ----------------------------------------------------------------- stale data

    [Fact]
    public async Task Price_change_after_the_summary_blocks_the_order()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "order_flowers", Order()));
        var (convId, reply) = await StartAndSend(host, Alice, "Send roses");
        Assert.Contains(reply.PendingAction!.Lines, l => l.Label == "Total" && l.Value == "52.50");

        using (var scope = host.NewScope())
        {
            var roses = await scope.Db.Bouquets.FirstAsync(b => b.Id == 1);
            roses.Price = 60m;
            await scope.Db.SaveChangesAsync();
        }

        host.Ai.Enqueue(FakeAi.Text("The price changed."));
        using (var scope = host.NewScope())
            await scope.Agent.ResolveActionAsync(Alice, convId, reply.PendingAction.Id, true, default);

        Assert.True(host.Ai.LastToolResult().IsError);
        using var verify = host.NewScope();
        Assert.Empty(await verify.Db.FlowerOrders.ToListAsync());
    }

    [Fact]
    public async Task Expired_confirmation_does_nothing()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "book_appointment", Book()));
        var (convId, reply) = await StartAndSend(host, Alice, "Book it");

        host.Time.Now = host.Time.Now.AddMinutes(16);
        host.Ai.Enqueue(FakeAi.Text("That expired."));
        using (var scope = host.NewScope())
            await scope.Agent.ResolveActionAsync(Alice, convId, reply.PendingAction!.Id, true, default);

        Assert.True(host.Ai.LastToolResult().IsError);
        using var verify = host.NewScope();
        Assert.Empty(await verify.Db.Appointments.ToListAsync());
    }

    // ----------------------------------------------------------------- validation

    [Theory]
    [InlineData("2026-12-14T07:00")] // already past (clock is 08:00 Monday)
    [InlineData("2026-12-19T09:00")] // Saturday: clinic closed
    [InlineData("2026-12-15T09:17")] // not on the clinic's slot grid
    public async Task Invalid_times_never_reach_the_user_as_a_confirmation(string time)
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "book_appointment", Book(time)))
               .Enqueue(FakeAi.Text("That time is not available."));

        var (_, reply) = await StartAndSend(host, Alice, "Book it");

        Assert.Null(reply.PendingAction);
        Assert.True(host.Ai.LastToolResult().IsError);
    }

    [Fact]
    public async Task Out_of_stock_bouquet_and_past_delivery_date_are_refused()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "order_flowers", Order(bouquetId: 4)))
               .Enqueue(FakeAi.Tool("t2", "order_flowers", Order(date: "2026-12-01")))
               .Enqueue(FakeAi.Text("Neither works."));

        var (_, reply) = await StartAndSend(host, Alice, "Order");

        Assert.Null(reply.PendingAction);
        Assert.Contains("out of stock", host.Ai.Requests[1].Messages.Last().Blocks[0].Text);
        Assert.Contains("past", host.Ai.Requests[2].Messages.Last().Blocks[0].Text);
    }

    [Fact]
    public async Task Garbage_tool_input_becomes_a_tool_error_not_a_crash()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "list_available_slots", new { doctor_id = "abc", date = 5 }))
               .Enqueue(FakeAi.Text("Let me ask you again."));

        var (_, reply) = await StartAndSend(host, Alice, "slots?");

        Assert.Equal("Let me ask you again.", reply.Text);
        Assert.True(host.Ai.LastToolResult().IsError);
    }

    [Fact]
    public async Task Unknown_tool_is_answered_with_an_error()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "delete_everything", new { }))
               .Enqueue(FakeAi.Text("I can't do that."));

        await StartAndSend(host, Alice, "do it");

        Assert.True(host.Ai.LastToolResult().IsError);
    }

    [Fact]
    public async Task Runaway_tool_loop_is_stopped()
    {
        using var host = new TestHost(new() { ["Agent:MaxToolRounds"] = "3" });
        for (var i = 0; i < 3; i++)
            host.Ai.Enqueue(FakeAi.Tool($"t{i}", "search_doctors", new { }));

        var (_, reply) = await StartAndSend(host, Alice, "loop");

        Assert.Contains("safe number of steps", reply.Text);
        Assert.Equal(3, host.Ai.Requests.Count);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public async Task Empty_messages_are_rejected(string text)
    {
        using var host = new TestHost();
        using var scope = host.NewScope();
        var id = await scope.Agent.StartConversationAsync(Alice, default);
        await Assert.ThrowsAsync<RequestValidationException>(() => scope.Agent.SendMessageAsync(Alice, id, text, default));
    }

    // ----------------------------------------------------------------- ownership / security

    [Fact]
    public async Task Another_user_cannot_read_send_to_or_resolve_my_conversation()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "book_appointment", Book()));
        var (convId, reply) = await StartAndSend(host, Alice, "Book it");

        using var scope = host.NewScope();
        await Assert.ThrowsAsync<NotFoundException>(() => scope.Agent.GetConversationAsync(Bob, convId, default));
        await Assert.ThrowsAsync<NotFoundException>(() => scope.Agent.SendMessageAsync(Bob, convId, "hi", default));
        await Assert.ThrowsAsync<NotFoundException>(() => scope.Agent.ResolveActionAsync(Bob, convId, reply.PendingAction!.Id, true, default));

        using var verify = host.NewScope();
        Assert.Empty(await verify.Db.Appointments.ToListAsync());
    }

    [Fact]
    public async Task Bob_cannot_resolve_Alices_action_through_his_own_conversation()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "book_appointment", Book()));
        var (_, aliceReply) = await StartAndSend(host, Alice, "Book it");

        using var scope = host.NewScope();
        var bobConv = await scope.Agent.StartConversationAsync(Bob, default);
        await Assert.ThrowsAsync<NotFoundException>(
            () => scope.Agent.ResolveActionAsync(Bob, bobConv, aliceReply.PendingAction!.Id, true, default));
    }

    [Fact]
    public async Task Booking_is_recorded_for_the_authenticated_user_not_a_model_supplied_id()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "book_appointment",
            new { doctor_id = 1, start_time = TestHost.Tomorrow9am, reason = "x", user_id = Bob }));
        var (convId, reply) = await StartAndSend(host, Alice, "Book it");
        host.Ai.Enqueue(FakeAi.Text("Done."));

        using (var scope = host.NewScope())
            await scope.Agent.ResolveActionAsync(Alice, convId, reply.PendingAction!.Id, true, default);

        using var verify = host.NewScope();
        Assert.Equal(Alice, (await verify.Db.Appointments.SingleAsync()).UserId);
    }

    [Fact]
    public async Task Cannot_send_a_new_message_while_an_approval_is_pending()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "book_appointment", Book()));
        var (convId, _) = await StartAndSend(host, Alice, "Book it");

        using var scope = host.NewScope();
        var ex = await Assert.ThrowsAsync<ConflictException>(() => scope.Agent.SendMessageAsync(Alice, convId, "also...", default));
        Assert.Equal("ACTION_PENDING", ex.Code);
    }

    // ----------------------------------------------------------------- AI failures

    [Fact]
    public async Task AI_outage_leaves_no_partial_history()
    {
        using var host = new TestHost();
        host.Ai.EnqueueFailure(new AiUnavailableException("down"));
        using var scope = host.NewScope();
        var id = await scope.Agent.StartConversationAsync(Alice, default);

        await Assert.ThrowsAsync<AiUnavailableException>(() => scope.Agent.SendMessageAsync(Alice, id, "hi", default));

        using var verify = host.NewScope();
        Assert.Empty((await verify.Agent.GetConversationAsync(Alice, id, default)).Messages);
    }

    [Fact]
    public async Task AI_outage_after_approval_still_reports_the_completed_booking()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "book_appointment", Book()));
        var (convId, reply) = await StartAndSend(host, Alice, "Book it");
        host.Ai.EnqueueFailure(new AiUnavailableException("down"));

        AgentReply done;
        using (var scope = host.NewScope())
            done = await scope.Agent.ResolveActionAsync(Alice, convId, reply.PendingAction!.Id, true, default);

        Assert.Contains("Appointment confirmed", done.Text);
        using var verify = host.NewScope();
        Assert.Single(await verify.Db.Appointments.ToListAsync());
    }

    [Fact]
    public async Task Refusal_is_reported_and_not_stored()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(new AiResponse([], AiStopReason.Refusal));

        var (convId, reply) = await StartAndSend(host, Alice, "something");

        Assert.Contains("can't help", reply.Text);
        using var scope = host.NewScope();
        Assert.Empty((await scope.Agent.GetConversationAsync(Alice, convId, default)).Messages);
    }

    // ----------------------------------------------------------------- recovery

    [Fact]
    public async Task Pending_confirmation_survives_a_reload()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Tool("t1", "book_appointment", Book()));
        var (convId, reply) = await StartAndSend(host, Alice, "Book it");

        using var scope = host.NewScope(); // a fresh request, as after a page refresh
        var view = await scope.Agent.GetConversationAsync(Alice, convId, default);

        Assert.Equal(reply.PendingAction!.Id, view.PendingAction!.Id);
        Assert.Equal(PendingActionStatus.Pending, (await scope.Db.PendingActions.SingleAsync()).Status);
    }

    [Fact]
    public async Task History_is_replayed_to_the_model_on_the_next_message()
    {
        using var host = new TestHost();
        host.Ai.Enqueue(FakeAi.Text("Hello! How can I help?"));
        var (convId, _) = await StartAndSend(host, Alice, "hi");

        host.Ai.Enqueue(FakeAi.Text("Sure."));
        using (var scope = host.NewScope())
            await scope.Agent.SendMessageAsync(Alice, convId, "find roses", default);

        var second = host.Ai.Requests.Last();
        Assert.Equal(3, second.Messages.Count); // user, assistant, user
        Assert.Equal("hi", second.Messages[0].Blocks[0].Text);
    }
}
