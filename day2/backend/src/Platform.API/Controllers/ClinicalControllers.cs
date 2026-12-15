using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Platform.Application.Abstractions.AI;
using Platform.Application.DTOs;
using Platform.Application.Services.Clinical;
using Platform.Domain.Common;
using Platform.Domain.Identity;
using Platform.Shared.Primitives;

namespace Platform.API.Controllers;

[Route("api/v1/clinical-records")]
[Authorize]
public sealed class ClinicalRecordsController : ApiControllerBase
{
    private readonly ClinicalRecordService _records;

    public ClinicalRecordsController(ClinicalRecordService records) => _records = records;

    [HttpGet]
    [ProducesResponseType(typeof(PagedResult<ClinicalRecordSummaryDto>), StatusCodes.Status200OK)]
    public async Task<ActionResult> List([FromQuery] ClinicalListQuery query,
        CancellationToken cancellationToken) =>
        Ok(await _records.ListAsync(query, cancellationToken));

    [HttpGet("{id:guid}")]
    [ProducesResponseType(typeof(ClinicalRecordDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<ClinicalRecordDto>> Get(Guid id, CancellationToken cancellationToken) =>
        Ok(await _records.GetAsync(id, cancellationToken));

    [HttpPost]
    [Authorize(Roles = $"{RoleNames.Doctor},{RoleNames.Administrator}")]
    [ProducesResponseType(typeof(ClinicalRecordDto), StatusCodes.Status201Created)]
    public async Task<ActionResult<ClinicalRecordDto>> Create([FromBody] CreateClinicalRecordRequest request,
        CancellationToken cancellationToken)
    {
        var record = await _records.CreateAsync(request, cancellationToken);
        return CreatedAtAction(nameof(Get), new { id = record.Id }, record);
    }

    [HttpPut("{id:guid}")]
    [Authorize(Roles = $"{RoleNames.Doctor},{RoleNames.Administrator}")]
    [ProducesResponseType(typeof(ClinicalRecordDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<ClinicalRecordDto>> Update(Guid id,
        [FromBody] UpdateClinicalRecordRequest request, CancellationToken cancellationToken) =>
        Ok(await _records.UpdateAsync(id, request, cancellationToken));

    [HttpPost("{id:guid}/submit")]
    [Authorize(Roles = $"{RoleNames.Doctor},{RoleNames.Administrator}")]
    [ProducesResponseType(typeof(ClinicalRecordDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<ClinicalRecordDto>> Submit(Guid id, [FromBody] RowVersionRequest request,
        CancellationToken cancellationToken) => Ok(await _records.SubmitAsync(id, request, cancellationToken));

    [HttpPost("{id:guid}/approve")]
    [Authorize(Roles = $"{RoleNames.Doctor},{RoleNames.Administrator}")]
    [ProducesResponseType(typeof(ClinicalRecordDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<ClinicalRecordDto>> Approve(Guid id, [FromBody] ApproveRequest request,
        CancellationToken cancellationToken) => Ok(await _records.ApproveAsync(id, request, cancellationToken));

    [HttpPost("{id:guid}/reject")]
    [Authorize(Roles = $"{RoleNames.Doctor},{RoleNames.Administrator}")]
    [ProducesResponseType(typeof(ClinicalRecordDto), StatusCodes.Status200OK)]
    public async Task<ActionResult<ClinicalRecordDto>> Reject(Guid id, [FromBody] RejectRequest request,
        CancellationToken cancellationToken) => Ok(await _records.RejectAsync(id, request, cancellationToken));
}

[Route("api/v1/clinical")]
[Authorize]
public sealed class ClinicalExtractionController : ApiControllerBase
{
    private readonly IClinicalExtractionService _extraction;
    private readonly ISpeechToTextService _speech;

    public ClinicalExtractionController(IClinicalExtractionService extraction, ISpeechToTextService speech)
    {
        _extraction = extraction;
        _speech = speech;
    }

    [HttpPost("extract")]
    [Authorize(Roles = $"{RoleNames.Doctor},{RoleNames.Administrator}")]
    [ProducesResponseType(typeof(ExtractionResponse<ClinicalExtractionData>), StatusCodes.Status200OK)]
    public async Task<ActionResult<ExtractionResponse<ClinicalExtractionData>>> Extract(
        [FromBody] TextExtractionRequest request, CancellationToken cancellationToken)
    {
        var source = ParseSource(request.Source);
        return Ok(await _extraction.ExtractAsync(request.Text, source, cancellationToken));
    }

    [HttpPost("transcribe")]
    [Authorize(Roles = $"{RoleNames.Doctor},{RoleNames.Administrator}")]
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
            WorkflowType.Clinical, cancellationToken);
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
