using Backend.Data;
using Backend.Models;
using Backend.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Backend.Controllers;

[ApiController]
[Route("api/domains")]
public class DomainsController(AppDbContext db) : ControllerBase
{
    /// <summary>Lists the configured businesses, including their required-field schema and quick prompts.</summary>
    [HttpGet]
    public async Task<IActionResult> Get()
    {
        var list = await db.BusinessDomains.AsNoTracking().OrderBy(d => d.Id).ToListAsync();
        return Ok(list.Select(d => new
        {
            d.Id,
            d.Name,
            d.Category,
            d.SystemInstructions,
            RequiredFields = DomainSchema.Fields(d),
            QuickPrompts = DomainSchema.QuickPrompts(d)
        }));
    }
}

[ApiController]
[Route("api/bookings")]
public class BookingsController(AppDbContext db) : ControllerBase
{
    /// <summary>All bookings (newest first) so the dashboard stays in sync.</summary>
    [HttpGet]
    public async Task<ActionResult<List<BookingDto>>> Get()
    {
        var rows = await db.Bookings.AsNoTracking().Include(b => b.Domain).OrderByDescending(b => b.Id).ToListAsync();
        return rows.Select(b => BookingDto.From(b, b.Domain?.Name ?? "", b.Domain?.Category ?? "")).ToList();
    }
}

[ApiController]
[Route("api/status")]
public class StatusController(IOptions<LlmOptions> options) : ControllerBase
{
    /// <summary>Tells the UI whether the Mock or the live LLM is answering.</summary>
    [HttpGet]
    public IActionResult Get() => Ok(new
    {
        Engine = options.Value.UseLive ? "live" : "mock",
        Model = options.Value.UseLive ? options.Value.Model : "rule-based mock",
        KeyMissing = !options.Value.UseMock && options.Value.EffectiveKey.Length == 0
    });
}

[ApiController]
[Route("api/chat")]
public class ChatController(
    AppDbContext db,
    ChatSessionStore store,
    MockChatEngine mock,
    AnthropicChatEngine live,
    IOptions<LlmOptions> options,
    ILogger<ChatController> log) : ControllerBase
{
    /// <summary>Send a user message; runs the tool-calling loop and returns the reply plus any booking created/updated.</summary>
    [HttpPost]
    public async Task<ActionResult<ChatResponse>> Post([FromBody] ChatRequest req, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(req.Message)) return BadRequest(new { error = "message is required" });
        if (string.IsNullOrWhiteSpace(req.SessionId)) return BadRequest(new { error = "sessionId is required" });

        var domain = await db.BusinessDomains.FindAsync(new object[] { req.DomainId }, ct);
        if (domain == null) return NotFound(new { error = $"Domain {req.DomainId} not found" });

        var session = store.GetOrCreate(req.SessionId, req.DomainId);
        await session.Lock.WaitAsync(ct);   // one turn at a time per session
        try
        {
            IChatEngine engine = options.Value.UseLive ? live : mock;
            var turn = new TurnContext(session);
            string reply;
            try
            {
                reply = await engine.RespondAsync(session, domain, req.Message.Trim(), turn, ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log.LogError(ex, "Chat turn failed");
                return StatusCode(502, new { error = ex.Message });
            }

            return new ChatResponse
            {
                SessionId = session.Id,
                Reply = reply,
                Engine = engine.Name,
                ToolCalls = turn.Calls,
                CollectedFields = new Dictionary<string, string>(session.Collected),
                Booking = turn.Booking == null ? null : BookingDto.From(turn.Booking, domain.Name, domain.Category)
            };
        }
        finally { session.Lock.Release(); }
    }
}
