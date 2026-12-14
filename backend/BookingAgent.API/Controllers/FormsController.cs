using System.Text.Json;
using BookingAgent.API.Common;
using BookingAgent.Application.Abstractions;
using BookingAgent.Application.Common;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace BookingAgent.API.Controllers;

public sealed record ExtractRequest(string Scenario, string Transcript, JsonElement? Current, string? TimeZoneId);

/// <summary>
/// Voice/text to form extraction gateway. Authenticated and rate limited; transcripts (which may contain health data)
/// are forwarded to the agent service and are NOT stored or logged here.
/// </summary>
[ApiController, Authorize, Route("api/forms"), EnableRateLimiting("chat")]
public class FormsController : ApiController
{
    private readonly IAgentClient _agent;
    public FormsController(IAgentClient agent) => _agent = agent;

    [HttpPost("extract")]
    public async Task<IActionResult> Extract(ExtractRequest req, CancellationToken ct)
    {
        var scenario = req.Scenario?.Trim().ToUpperInvariant();
        if (scenario is not ("CLINICAL" or "LOGISTICS"))
            return Problem(new OperationError { Code = ErrorCodes.ValidationFailed, Message = "scenario must be CLINICAL or LOGISTICS." });
        var text = req.Transcript?.Trim();
        if (string.IsNullOrEmpty(text) || text.Length > 8000)
            return Problem(new OperationError { Code = ErrorCodes.ValidationFailed, Message = "transcript is required (max 8000 characters)." });
        text = new string(text.Where(c => !char.IsControl(c) || c is '\n' or '\t').ToArray());

        var body = JsonSerializer.SerializeToElement(new
        {
            scenario, transcript = text, current = req.Current, timeZoneId = TimeZones.Find(req.TimeZoneId ?? Ctx.TimeZoneId).Id
        });
        var result = await _agent.ExtractAsync(body, ct);
        if (result is null)
            return StatusCode(503, new ProblemDetails { Status = 503, Title = "AGENT_UNAVAILABLE", Detail = "The extraction service is unavailable right now. You can still fill the form manually." });
        return Content(result.Value.GetRawText(), "application/json");
    }
}
