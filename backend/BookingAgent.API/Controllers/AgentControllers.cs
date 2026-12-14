using System.Text.Json;
using System.Text.RegularExpressions;
using BookingAgent.API.Common;
using BookingAgent.Application.Abstractions;
using BookingAgent.Application.Common;
using BookingAgent.Application.Contracts;
using BookingAgent.Application.Services;
using BookingAgent.Domain.Entities;
using BookingAgent.Domain.Enums;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace BookingAgent.API.Controllers;

public sealed record ChatConfirmation(Guid ActionId, bool Approved);

public sealed record ChatRequest(Guid? SessionId, string? Message, string? SelectionId, ChatConfirmation? Confirmation, string? TimeZoneId);

public sealed record ChatReply(Guid SessionId, string Reply, JsonElement? Ui, bool Degraded);

/// <summary>
/// Gateway between the browser and the LangGraph agent service. It owns authentication, the human confirmation gate,
/// persistence of the (redacted) transcript and graceful degradation when the agent/LLM is down.
/// </summary>
[ApiController, Authorize, Route("api/agent")]
public partial class AgentController : ApiController
{
    [GeneratedRegex(@"^\s*(yes|yep|yeah|yup|y|confirm|confirmed|ok|okay|sure|go ahead|please do|proceed|book it|do it|place it|place the order)\W*$", RegexOptions.IgnoreCase)]
    private static partial Regex Affirmative();
    [GeneratedRegex(@"^\s*(no|nope|n|cancel|stop|don'?t|do not|never ?mind|abort)\W*$", RegexOptions.IgnoreCase)]
    private static partial Regex Negative();

    private readonly ChatService _chat;
    private readonly ActionService _actions;
    private readonly AuthService _auth;
    private readonly IAgentClient _agent;
    private readonly IAppDbContext _db;
    private readonly IClock _clock;
    private readonly ILogger<AgentController> _log;

    public AgentController(ChatService chat, ActionService actions, AuthService auth, IAgentClient agent, IAppDbContext db, IClock clock, ILogger<AgentController> log)
    { _chat = chat; _actions = actions; _auth = auth; _agent = agent; _db = db; _clock = clock; _log = log; }

    [HttpPost("chat"), EnableRateLimiting("chat")]
    public async Task<IActionResult> Chat(ChatRequest req, CancellationToken ct)
    {
        var ctx = Ctx;
        var text = req.Message?.Trim();
        if (string.IsNullOrEmpty(text) && req.Confirmation == null && string.IsNullOrEmpty(req.SelectionId))
            return Problem(new OperationError { Code = ErrorCodes.ValidationFailed, Message = "Message is required." });
        if (text is { Length: > 2000 })
            return Problem(new OperationError { Code = ErrorCodes.ValidationFailed, Message = "Message is too long (max 2000 characters)." });
        text = text == null ? null : new string(text.Where(c => !char.IsControl(c) || c is '\n' or '\t').ToArray());

        var (session, idle) = await _chat.GetOrCreateSessionAsync(ctx.UserId, req.SessionId, ct);
        var sid = session.Id.ToString();
        var history = idle ? (await _chat.RecentAsync(ctx.UserId, session.Id, 8, ct)).Select(m => new AgentHistoryItem(m.Role == ChatRole.User ? "user" : "assistant", m.Content)).ToList() : null;

        // ---- Human confirmation gate (deterministic; the LLM never decides whether the user said yes) ----
        AgentConfirmation? confirmation = null;
        if (req.Confirmation != null)
        {
            var c = await _actions.ConfirmAsync(ctx, req.Confirmation.ActionId, req.Confirmation.Approved, ct);
            if (!c.IsSuccess) return await ReplyAsync(session, ctx, text ?? "(confirmation)", c.Error!.Message, null, false, ct);
            confirmation = new AgentConfirmation(req.Confirmation.ActionId, req.Confirmation.Approved);
        }
        else if (!string.IsNullOrEmpty(text) && (Affirmative().IsMatch(text) || Negative().IsMatch(text)))
        {
            var pending = await _db.PendingActions.AsNoTracking()
                .Where(a => a.UserId == ctx.UserId && a.SessionId == sid && a.Status == PendingActionStatus.Pending && a.ExpiresAtUtc > _clock.UtcNow)
                .OrderByDescending(a => a.CreatedAtUtc).FirstOrDefaultAsync(ct);
            if (pending != null)
            {
                var approve = Affirmative().IsMatch(text);
                var c = await _actions.ConfirmAsync(ctx, pending.Id, approve, ct);
                if (c.IsSuccess) confirmation = new AgentConfirmation(pending.Id, approve);
            }
        }

        var profile = await _auth.GetProfileAsync(ctx.UserId, ct);
        if (!profile.IsSuccess) return Problem(profile.Error!);
        var u = profile.Value!;
        var token = HttpContext.Request.Headers.Authorization.ToString()["Bearer ".Length..];

        await _chat.AddAsync(session, ctx.UserId, ChatRole.User, text ?? (confirmation?.Approved == true ? "(confirmed)" : req.SelectionId != null ? "(selected an option)" : "(declined)"), null, ct);

        var tz = TimeZones.Find(req.TimeZoneId ?? u.TimeZoneId).Id;
        var response = await _agent.ChatAsync(new AgentChatRequest(sid, text, confirmation, req.SelectionId, token, tz,
            new AgentProfile(u.FullName, u.Phone, u.DefaultAddress, u.DefaultPostalCode), idle, history), ct);

        return await ReplyAsync(session, ctx, null, response.Reply, response.Ui, response.Degraded, ct);
    }

    private async Task<IActionResult> ReplyAsync(ChatSession session, UserContext ctx, string? userText, string reply, JsonElement? ui, bool degraded, CancellationToken ct)
    {
        if (userText != null) await _chat.AddAsync(session, ctx.UserId, ChatRole.User, userText, null, ct);
        await _chat.AddAsync(session, ctx.UserId, ChatRole.Assistant, reply, ui?.GetRawText(), ct);
        return Ok(new ChatReply(session.Id, reply, ui, degraded));
    }

    [HttpGet("sessions")]
    public async Task<IActionResult> Sessions(CancellationToken ct) =>
        Ok((await _chat.ListSessionsAsync(Ctx.UserId, ct)).Select(s => new { id = s.Id, title = s.Title, lastActiveUtc = s.LastActiveUtc }));

    [HttpGet("sessions/{id:guid}/messages")]
    public async Task<IActionResult> Messages(Guid id, CancellationToken ct)
    {
        var msgs = await _chat.RecentAsync(Ctx.UserId, id, 100, ct); // ownership enforced by UserId filter
        return Ok(msgs.Select(m => new ChatMessageDto(m.Id, m.Role.ToString().ToLowerInvariant(), m.Content, m.CreatedAtUtc,
            m.UiJson == null ? null : JsonSerializer.Deserialize<JsonElement>(m.UiJson))));
    }

    [HttpDelete("sessions/{id:guid}")]
    public async Task<IActionResult> Close(Guid id, CancellationToken ct) => await _chat.CloseAsync(Ctx.UserId, id, ct) ? NoContent() : NotFound();
}

/// <summary>
/// Tool endpoints called by the LangGraph agent. They run with the END USER's forwarded JWT, so ownership and role
/// checks are enforced exactly as for a direct API call. The agent has no extra privileges.
/// </summary>
[ApiController, Authorize, Route("api/tools")]
public class ToolsController : ApiController
{
    private readonly ActionService _actions;
    private readonly SupportService _support;
    public ToolsController(ActionService actions, SupportService support) { _actions = actions; _support = support; }

    private string Session => Request.Headers["X-Session-Id"].FirstOrDefault() is { Length: > 0 and <= 64 } s ? s : "default";

    [HttpPost("prepare/appointment")] public async Task<IActionResult> PrepareAppt(BookAppointmentPayload p, CancellationToken ct) => ToResponse(await _actions.PrepareBookAppointmentAsync(Ctx, Session, p, ct));
    [HttpPost("prepare/reschedule")] public async Task<IActionResult> PrepareResched(ReschedulePayload p, CancellationToken ct) => ToResponse(await _actions.PrepareRescheduleAsync(Ctx, Session, p, ct));
    [HttpPost("prepare/cancel-appointment")] public async Task<IActionResult> PrepareCancelAppt(CancelAppointmentPayload p, CancellationToken ct) => ToResponse(await _actions.PrepareCancelAppointmentAsync(Ctx, Session, p, ct));
    [HttpPost("prepare/table")] public async Task<IActionResult> PrepareTable(BookTablePayload p, CancellationToken ct) => ToResponse(await _actions.PrepareBookTableAsync(Ctx, Session, p, ct));
    [HttpPost("prepare/order")] public async Task<IActionResult> PrepareOrder(OrderRequest p, CancellationToken ct) => ToResponse(await _actions.PrepareOrderAsync(Ctx, Session, p, ct));
    [HttpPost("prepare/cancel-order")] public async Task<IActionResult> PrepareCancelOrder(CancelOrderPayload p, CancellationToken ct) => ToResponse(await _actions.PrepareCancelOrderAsync(Ctx, Session, p, ct));

    /// <summary>Executes a previously CONFIRMED action. Fails with NOT_CONFIRMED unless the human confirmed it.</summary>
    [HttpPost("execute/{actionId:guid}")]
    public async Task<IActionResult> Execute(Guid actionId, CancellationToken ct) => ToResponse(await _actions.ExecuteAsync(Ctx, actionId, ct));

    [HttpGet("actions/{actionId:guid}")]
    public async Task<IActionResult> GetAction(Guid actionId, CancellationToken ct) => ToResponse(await _actions.GetAsync(Ctx, actionId, ct));

    public sealed record EscalateRequest(string Reason);

    [HttpPost("support/escalate")]
    public async Task<IActionResult> Escalate(EscalateRequest req, CancellationToken ct) =>
        Ok(await _support.CreateAsync(Ctx.UserId, Session, string.IsNullOrWhiteSpace(req.Reason) ? "User requested a human agent" : req.Reason, ct));
}
