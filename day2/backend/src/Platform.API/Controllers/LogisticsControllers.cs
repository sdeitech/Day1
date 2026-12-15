using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Platform.Application.Abstractions.AI;
using Platform.Application.DTOs;
using Platform.Application.Services.Logistics;
using Platform.Domain.Common;
using Platform.Domain.Identity;
using Platform.Shared.Primitives;

namespace Platform.API.Controllers;

[Route("api/v1/logistics-bookings")]
[Authorize]
public sealed class LogisticsBookingsController : ApiControllerBase
{
    private readonly LogisticsBookingService _bookings;

    public LogisticsBookingsController(LogisticsBookingService bookings) => _bookings = bookings;

    [HttpGet]
    [ProducesResponseType(typeof(PagedResult<LogisticsBookingSummaryDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult> List([FromQuery] LogisticsListQuery query,
        CancellationToken cancellationToken) =>
        Ok(await _bookings.ListAsync(query, cancellationToken));

    [HttpGet("{id:guid}")]
    [ProducesResponseType(typeof(LogisticsBookingDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<LogisticsBookingDto>> Get(Guid id, CancellationToken cancellationToken) =>
        Ok(await _bookings.GetAsync(id, cancellationToken));

    [HttpPost]
    [Authorize(Roles = $"{RoleNames.LogisticsOperator},{RoleNames.Administrator}")]
    [ProducesResponseType(typeof(LogisticsBookingDto), StatusCodes.Status201Created)]
    public async Task<ActionResult<LogisticsBookingDto>> Create(
        [FromBody] CreateLogisticsBookingRequest request, CancellationToken cancellationToken)
    {
        var booking = await _bookings.CreateAsync(request, cancellationToken);
        return CreatedAtAction(nameof(Get), new { id = booking.Id }, booking);
    }

    [HttpPut("{id:guid}")]
    [Authorize(Roles = $"{RoleNames.LogisticsOperator},{RoleNames.Administrator}")]
    [ProducesResponseType(typeof(LogisticsBookingDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<LogisticsBookingDto>> Update(Guid id,
        [FromBody] UpdateLogisticsBookingRequest request, CancellationToken cancellationToken) =>
        Ok(await _bookings.UpdateAsync(id, request, cancellationToken));

    [HttpPost("{id:guid}/submit")]
    [Authorize(Roles = $"{RoleNames.LogisticsOperator},{RoleNames.Administrator}")]
    [ProducesResponseType(typeof(LogisticsBookingDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<LogisticsBookingDto>> Submit(Guid id, [FromBody] RowVersionRequest request,
        CancellationToken cancellationToken) => Ok(await _bookings.SubmitAsync(id, request, cancellationToken));

    [HttpPost("{id:guid}/confirm")]
    [Authorize(Roles = $"{RoleNames.LogisticsOperator},{RoleNames.Administrator}")]
    [ProducesResponseType(typeof(LogisticsBookingDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<LogisticsBookingDto>> Confirm(Guid id,
        [FromBody] ConfirmBookingRequest request, CancellationToken cancellationToken) =>
        Ok(await _bookings.ConfirmAsync(id, request, cancellationToken));

    [HttpPost("{id:guid}/cancel")]
    [Authorize(Roles = $"{RoleNames.LogisticsOperator},{RoleNames.Administrator}")]
    [ProducesResponseType(typeof(LogisticsBookingDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<LogisticsBookingDto>> Cancel(Guid id,
        [FromBody] CancelBookingRequest request, CancellationToken cancellationToken) =>
        Ok(await _bookings.CancelAsync(id, request, cancellationToken));
}

[Route("api/v1/logistics")]
[Authorize]
public sealed class LogisticsExtractionController : ApiControllerBase
{
    private readonly ILogisticsExtractionService _extraction;
    private readonly ISpeechToTextService _speech;

    public LogisticsExtractionController(ILogisticsExtractionService extraction, ISpeechToTextService speech)
    {
        _extraction = extraction;
        _speech = speech;
    }

    [HttpPost("extract")]
    [Authorize(Roles = $"{RoleNames.LogisticsOperator},{RoleNames.Administrator}")]
    [ProducesResponseType(typeof(ExtractionResponse<LogisticsExtractionData>), StatusCodes.Status200OK)]
    public async Task<ActionResult<ExtractionResponse<LogisticsExtractionData>>> Extract(
        [FromBody] TextExtractionRequest request, CancellationToken cancellationToken)
    {
        var source = ParseSource(request.Source);
        return Ok(await _extraction.ExtractAsync(request.Text, source, cancellationToken));
    }

    [HttpPost("transcribe")]
    [Authorize(Roles = $"{RoleNames.LogisticsOperator},{RoleNames.Administrator}")]
    [RequestSizeLimit(30 * 1024 * 1024)]
    [ProducesResponseType(typeof(TranscriptionResponse), StatusCodes.Status200OK)]
    public async Task<ActionResult<TranscriptionResponse>> Transcribe([FromForm] IFormFile file,
        CancellationToken cancellationToken)
    {
        if (file is null || file.Length == 0)
        {
            return BadRequest(new ValidationProblemDetails(new Dictionary<string, string[]>
            {
                ["file"] = new[] { "Select an audio file to transcribe." }
            }));
        }

        await using var stream = file.OpenReadStream();
        var result = await _speech.TranscribeAsync(stream, file.FileName, file.ContentType, file.Length,
            WorkflowType.Logistics, cancellationToken);
        return Ok(result);
    }

    private static InputSource ParseSource(string? source) =>
        source?.Trim().ToLowerInvariant() switch
        {
            "voice" => InputSource.Voice,
            "upload" => InputSource.Upload,
            _ => InputSource.Text
        };
}
