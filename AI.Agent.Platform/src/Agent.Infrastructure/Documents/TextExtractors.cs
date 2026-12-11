using System.Text;
using Agent.Application.Abstractions;
using UglyToad.PdfPig;

namespace Agent.Infrastructure.Documents;

public sealed class PlainTextExtractor : IDocumentTextExtractor
{
    private static readonly string[] Extensions = [".txt", ".md", ".markdown", ".csv"];

    public bool Supports(string fileName, string contentType) =>
        Extensions.Contains(Path.GetExtension(fileName), StringComparer.OrdinalIgnoreCase) || contentType.StartsWith("text/", StringComparison.OrdinalIgnoreCase);

    public async Task<string> ExtractAsync(Stream content, string fileName, CancellationToken ct)
    {
        using var reader = new StreamReader(content, Encoding.UTF8, detectEncodingFromByteOrderMarks: true);
        return await reader.ReadToEndAsync(ct);
    }
}

public sealed class PdfTextExtractor : IDocumentTextExtractor
{
    public bool Supports(string fileName, string contentType) =>
        Path.GetExtension(fileName).Equals(".pdf", StringComparison.OrdinalIgnoreCase) || contentType == "application/pdf";

    public async Task<string> ExtractAsync(Stream content, string fileName, CancellationToken ct)
    {
        using var buffer = new MemoryStream();
        await content.CopyToAsync(buffer, ct);
        using var document = PdfDocument.Open(buffer.ToArray());
        var sb = new StringBuilder();
        foreach (var page in document.GetPages())
        {
            ct.ThrowIfCancellationRequested();
            sb.AppendLine(page.Text).AppendLine();
        }
        return sb.ToString();
    }
}
