using Backend.Flms;
using Microsoft.AspNetCore.Mvc;

namespace Backend.Controllers;

[ApiController]
[Route("api/flms")]
public class FlmsController(FlmsService svc) : ControllerBase
{
    /// <summary>Demo identities (a real deployment would take the user and tenant from sign-in).</summary>
    [HttpGet("users")]
    public ActionResult<List<FlmsUserDto>> Users() => svc.UserDtos();

    /// <summary>Plan vs the PM's manual forecast vs the AI forecast, for every active project in the user's scope.</summary>
    [HttpGet("projects")]
    public ActionResult<List<PortfolioRow>> Projects([FromQuery] string userId)
        => svc.User(userId) is { } u ? svc.Portfolio(u) : Unauthorized(new { error = "Unknown user." });

    /// <summary>One project. Returns 404 both for "does not exist" and "belongs to another tenant / outside your scope".</summary>
    [HttpGet("projects/{code}")]
    public ActionResult<ProjectDetail> Project(string code, [FromQuery] string userId)
    {
        if (svc.User(userId) is not { } u) return Unauthorized(new { error = "Unknown user." });
        return svc.Detail(u, code) is { } d ? d : NotFound(new { error = $"Project {code} was not found in your organisation's data." });
    }

    /// <summary>The nightly agent job, run on demand. Reads approved data, writes only AI forecasts and AI actions.</summary>
    [HttpPost("run")]
    public ActionResult<RunResult> Run([FromQuery] string userId)
        => svc.User(userId) is { } u ? svc.RunForUser(u) : Unauthorized(new { error = "Unknown user." });

    /// <summary>The PM accepts, edits or rejects a suggested action. Only the AI action table is updated.</summary>
    [HttpPost("actions/{id:int}/decision")]
    public ActionResult<ActionRow> Decision(int id, [FromBody] DecisionRequest req)
    {
        if (svc.User(req.UserId) is not { } u) return Unauthorized(new { error = "Unknown user." });
        var (row, error) = svc.Decide(u, id, req.Decision, req.EditedText);
        return row is not null ? row : error!.StartsWith("Only") ? StatusCode(403, new { error }) : BadRequest(new { error });
    }

    /// <summary>The weekly red / amber / green summary for the user's business units.</summary>
    [HttpGet("summary")]
    public ActionResult<WeeklySummary> Summary([FromQuery] string userId)
        => svc.User(userId) is { } u ? svc.Summary(u) : Unauthorized(new { error = "Unknown user." });

    /// <summary>Ask in plain language, e.g. "Why is Orion Highway Upgrade late?". Answers come from the user's own tenant only.</summary>
    [HttpPost("ask")]
    public ActionResult<AskResult> Ask([FromBody] AskRequest req)
    {
        if (svc.User(req.UserId) is not { } u) return Unauthorized(new { error = "Unknown user." });
        if (string.IsNullOrWhiteSpace(req.Question) || req.Question.Length > 500) return BadRequest(new { error = "question is required (max 500 characters)." });
        return svc.Ask(u, req.Question, req.ProjectCode);
    }

    /// <summary>On finished projects: what the PM forecast vs what the agent would have forecast on the same day, against what really happened.</summary>
    [HttpGet("backtest")]
    public ActionResult<BacktestResult> Backtest([FromQuery] string userId)
        => svc.User(userId) is { } u ? svc.Backtest(u) : Unauthorized(new { error = "Unknown user." });

    /// <summary>Which tables are approved (read-only for the agent) and which the agent writes; tenant database file; approved-data fingerprint.</summary>
    [HttpGet("safety")]
    public ActionResult<SafetyInfo> Safety([FromQuery] string userId)
        => svc.User(userId) is { } u ? svc.Safety(u) : Unauthorized(new { error = "Unknown user." });
}
