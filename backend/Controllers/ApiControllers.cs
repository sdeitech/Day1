using System.Text.Json;
using Backend.Data;
using Backend.Models;
using Backend.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Backend.Controllers;

[ApiController]
[Route("api/domains")]
public class DomainsController(AppDbContext db) : ControllerBase
{
    /// <summary>Lists configured businesses/domains with their required-field schema.</summary>
    [HttpGet]
    public async Task<ActionResult<IEnumerable<DomainDto>>> Get()
    {
        var list = await db.BusinessDomains.AsNoTracking().OrderBy(d => d.Id).ToListAsync();
        return list.Select(d => new DomainDto(d.Id, d.Name, d.Category, d.SystemInstructions,
            ToolExecutor.RequiredFields(d),
            JsonSerializer.Deserialize<List<string>>(d.QuickPromptsJson) ?? new())).ToList();
    }
}

[ApiController]
[Route("api/chat")]
public class ChatController(ChatService chat) : ControllerBase
{
    /// <summary>Send a user message; runs the LLM tool-calling loop and returns the reply.</summary>
    [HttpPost]
    public async Task<ActionResult<ChatResponse>> Post([FromBody] ChatRequest req, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(req.SessionId) || string.IsNullOrWhiteSpace(req.Message))
            return BadRequest(new { error = "sessionId and message are required." });
        var res = await chat.HandleAsync(req, ct);
        return res is null ? NotFound(new { error = "Unknown domainId." }) : res;
    }
}

[ApiController]
[Route("api/bookings")]
public class BookingsController(AppDbContext db) : ControllerBase
{
    /// <summary>All bookings (newest first) - polled by the live dashboard.</summary>
    [HttpGet]
    public async Task<ActionResult<IEnumerable<BookingDto>>> Get()
    {
        var list = await db.Bookings.Include(b => b.Domain).AsNoTracking().ToListAsync();
        return list.OrderByDescending(b => b.CreatedAt).Select(BookingDto.From).ToList();
    }
}
