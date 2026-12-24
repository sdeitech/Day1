using Microsoft.AspNetCore.Mvc;

namespace Backend.Advisor;

public record PharmacyRequest(string Role, bool DiabeticOnly, string? PatientId);
public record ClaimRequest(string Domain, string? Role, string Text, List<string>? Cites);

[ApiController]
[Route("api/advisor")]
public class AdvisorController(AdvisorLlm llm) : ControllerBase
{
    static Library? Lib(string domain) => domain switch { "ess" => SupplierAgent.Library(), "hss" => PharmacyAgent.Library(), _ => null };
    static string RoleFor(string domain, string? role) => domain == "ess" ? "buyer" : role == "caremanager" ? "caremanager" : "analyst";

    static object Result(Workspace ws, string engine, object extra) => new
    {
        engine, trace = ws.Trace, claims = ws.Claims, rejected = ws.Rejected, figures = ws.Figures, extra,
        reproduced = Reproduce(ws)
    };

    /// <summary>Recomputes every figure from a fresh copy of the evidence, by its formula alone, and compares.</summary>
    static object Reproduce(Workspace ws)
    {
        var fresh = new Workspace(ws.Figures.Any(f => f.Inputs.Any(i => i.StartsWith("RX"))) ? PharmacyAgent.Library() : SupplierAgent.Library(), ws.Role);
        foreach (var f in ws.Figures) fresh.Fig(f.Label, f.Formula, f.Unit);
        var matched = ws.Figures.Zip(fresh.Figures).Count(p => Math.Abs(p.First.Value - p.Second.Value) < 0.001);
        return new { total = ws.Figures.Count, matched };
    }

    [HttpGet("meta")]
    public IActionResult Meta() => Ok(new { engine = llm.Engine, patients = PharmacyAgent.Patients.Select(p => new { p.Id, p.Label, p.Diabetic }), defaults = new SupplierInput() });

    [HttpPost("suppliers")]
    public async Task<IActionResult> Suppliers([FromBody] SupplierInput p, CancellationToken ct)
    {
        if (p.Quantity is < 1 or > 10000 || p.CoverYears is < 1 or > 6 || p.MaxDeliveryDays < 1 || p.MaxUnitPrice <= 0) return BadRequest(new { error = "Check quantity (1-10000), cover years (1-6), delivery days and price limit." });
        var w = new[] { p.CostWeight, p.HistoryWeight, p.SupportWeight, p.DeliveryWeight };
        if (w.Any(x => x < 0 || x > 100) || w.Sum() <= 0) return BadRequest(new { error = "Weights must be 0-100 and not all zero." });
        var (ws, rows, selected) = SupplierAgent.Run(p);
        await llm.AddSummaryAsync(ws, ct);
        return Ok(Result(ws, llm.Engine, new { rows, selected }));
    }

    [HttpPost("pharmacy")]
    public async Task<IActionResult> Pharmacy([FromBody] PharmacyRequest p, CancellationToken ct)
    {
        var role = RoleFor("hss", p.Role);
        if (!string.IsNullOrEmpty(p.PatientId) && role != "caremanager") return StatusCode(403, new { error = "Only a care manager may open a member record." });
        var (ws, drivers, patient) = PharmacyAgent.Run(role, p.DiabeticOnly, p.PatientId);
        await llm.AddSummaryAsync(ws, ct);
        return Ok(Result(ws, llm.Engine, new { drivers, patient }));
    }

    [HttpGet("evidence/{id}")]
    public IActionResult Evidence(string id, [FromQuery] string domain, [FromQuery] string? role)
    {
        var lib = Lib(domain);
        if (lib == null || !lib.Items.TryGetValue(id, out var e)) return NotFound(new { error = $"{id} does not resolve to any evidence." });
        if (e.Blocked(RoleFor(domain, role)) is { } why) return StatusCode(403, new { error = $"{id}: {why}." });
        return Ok(e);
    }

    /// <summary>Trainer check: type any claim with citations and see whether it is accepted.</summary>
    [HttpPost("check-claim")]
    public IActionResult Check([FromBody] ClaimRequest c)
    {
        var lib = Lib(c.Domain);
        if (lib == null || string.IsNullOrWhiteSpace(c.Text)) return BadRequest(new { error = "Write a claim first." });
        var reason = ClaimChecker.Check(c.Text, c.Cites ?? new(), RoleFor(c.Domain, c.Role), lib);
        return Ok(new { accepted = reason == null, reason = reason ?? "Citations resolve, the source is authorised and the wording and numbers are found in it." });
    }
}
