using System.Text;
using RagAgent.Models;

namespace RagAgent.Plugins;

/// <summary>Shared helpers for the tool plugins. Result codes are fixed so the system prompt can rely on them.</summary>
internal static class ToolHelpers
{
    public const string AccessDenied = "ACCESS_DENIED";
    public const string NoResults = "NO_RESULTS";

    public static IEnumerable<T> FilterByDate<T>(IEnumerable<T> docs, string? fromDate, string? toDate)
        where T : DocumentBase
    {
        if (DateOnly.TryParse(fromDate, out var from)) docs = docs.Where(d => d.Date >= from);
        if (DateOnly.TryParse(toDate, out var to)) docs = docs.Where(d => d.Date <= to);
        return docs;
    }

    public static IEnumerable<T> FilterByType<T>(IEnumerable<T> docs, string? documentType)
        where T : DocumentBase =>
        string.IsNullOrWhiteSpace(documentType)
            ? docs
            : docs.Where(d => d.Type.Equals(documentType.Trim(), StringComparison.OrdinalIgnoreCase));

    public static string Format(IEnumerable<DocumentBase> docs, string header)
    {
        var list = docs.ToList();
        if (list.Count == 0) return $"{NoResults}: no matching documents were found.";

        var sb = new StringBuilder();
        sb.AppendLine($"{header} ({list.Count} document(s)):");
        foreach (var d in list)
        {
            sb.AppendLine();
            sb.AppendLine(d.ToSourceBlock());
        }
        return sb.ToString();
    }
}
