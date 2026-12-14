using Backend.Models;
using Backend.Services;
using Microsoft.AspNetCore.Mvc;

namespace Backend.Controllers;

[ApiController]
[Route("api/consultations")]
public class ConsultationsController(ConsultationService svc) : ControllerBase
{
    /// <summary>Extracts structured clinical data from a doctor-patient conversation transcript.</summary>
    [HttpPost("extract")]
    public async Task<ActionResult<ExtractResponse>> Extract([FromBody] ExtractRequest req, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(req.Transcript))
            return BadRequest(new { error = "transcript is required." });
        if (req.Transcript.Length > 50_000)
            return BadRequest(new { error = "transcript is too long (max 50,000 characters)." });
        return await svc.ExtractAsync(req.Transcript, ct);
    }
}
