using Backend.Models;
using Backend.Services;
using Microsoft.AspNetCore.Mvc;

namespace Backend.Controllers;

[ApiController]
[Route("api/shipments")]
public class ShipmentsController(ShipmentService svc) : ControllerBase
{
    /// <summary>Extracts structured shipment-booking details from a customer/agent conversation.</summary>
    [HttpPost("extract")]
    public async Task<ActionResult<ShipmentExtractResponse>> Extract([FromBody] ExtractRequest req, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(req.Transcript)) return BadRequest(new { error = "transcript is required." });
        if (req.Transcript.Length > 50_000) return BadRequest(new { error = "transcript is too long (max 50,000 characters)." });
        return await svc.ExtractAsync(req.Transcript, ct);
    }
}
