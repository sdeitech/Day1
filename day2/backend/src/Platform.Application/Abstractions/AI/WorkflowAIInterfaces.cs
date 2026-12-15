using Platform.Application.DTOs;

namespace Platform.Application.Abstractions.AI;

public interface IClinicalExtractionService
{
    Task<ExtractionResponse<ClinicalExtractionData>> ExtractAsync(string input,
        Domain.Common.InputSource source, CancellationToken cancellationToken);
}

public interface ILogisticsExtractionService
{
    Task<ExtractionResponse<LogisticsExtractionData>> ExtractAsync(string input,
        Domain.Common.InputSource source, CancellationToken cancellationToken);
}

public interface ISpeechToTextService
{
    Task<TranscriptionResponse> TranscribeAsync(Stream audio, string fileName, string contentType, long lengthBytes,
        Domain.Common.WorkflowType workflow, CancellationToken cancellationToken);
}
