using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Components;

namespace AgenticForecast.Web.Services;

/// <summary>
/// Tiny, safe markdown-to-HTML for the agent's answers: headings, bold, italics, inline code,
/// bullet and numbered lists, tables and paragraphs. All text is HTML-encoded first.
/// </summary>
public static partial class Markdown
{
    public static MarkupString ToHtml(string? markdown)
    {
        if (string.IsNullOrWhiteSpace(markdown)) return new MarkupString("");
        var lines = markdown.Replace("\r\n", "\n").Split('\n');
        var sb = new StringBuilder();
        string? openList = null;
        var paragraph = new List<string>();

        void FlushParagraph()
        {
            if (paragraph.Count == 0) return;
            sb.Append("<p>").Append(string.Join("<br/>", paragraph.Select(Inline))).Append("</p>");
            paragraph.Clear();
        }
        void CloseList()
        {
            if (openList is null) return;
            sb.Append($"</{openList}>");
            openList = null;
        }

        for (var i = 0; i < lines.Length; i++)
        {
            var line = lines[i].TrimEnd();
            var trimmed = line.TrimStart();

            if (trimmed.Length == 0) { FlushParagraph(); CloseList(); continue; }

            // table: header row + separator row
            if (trimmed.StartsWith('|') && i + 1 < lines.Length && TableSeparator().IsMatch(lines[i + 1].Trim()))
            {
                FlushParagraph(); CloseList();
                sb.Append("<div class=\"table-responsive\"><table class=\"table table-sm table-bordered\"><thead><tr>");
                foreach (var cell in Cells(trimmed)) sb.Append("<th>").Append(Inline(cell)).Append("</th>");
                sb.Append("</tr></thead><tbody>");
                i += 2;
                while (i < lines.Length && lines[i].TrimStart().StartsWith('|'))
                {
                    sb.Append("<tr>");
                    foreach (var cell in Cells(lines[i].Trim())) sb.Append("<td>").Append(Inline(cell)).Append("</td>");
                    sb.Append("</tr>");
                    i++;
                }
                i--;
                sb.Append("</tbody></table></div>");
                continue;
            }

            var heading = Heading().Match(trimmed);
            if (heading.Success)
            {
                FlushParagraph(); CloseList();
                var level = Math.Min(6, heading.Groups[1].Value.Length + 3); // # -> h4, keeps sizes modest
                sb.Append($"<h{level}>").Append(Inline(heading.Groups[2].Value)).Append($"</h{level}>");
                continue;
            }

            var bullet = Bullet().Match(trimmed);
            var number = Numbered().Match(trimmed);
            if (bullet.Success || number.Success)
            {
                FlushParagraph();
                var tag = bullet.Success ? "ul" : "ol";
                if (openList != tag) { CloseList(); sb.Append($"<{tag}>"); openList = tag; }
                sb.Append("<li>").Append(Inline((bullet.Success ? bullet : number).Groups[1].Value)).Append("</li>");
                continue;
            }

            CloseList();
            paragraph.Add(trimmed);
        }
        FlushParagraph();
        CloseList();
        return new MarkupString(sb.ToString());
    }

    private static IEnumerable<string> Cells(string row) =>
        row.Trim().Trim('|').Split('|').Select(c => c.Trim());

    private static string Inline(string text)
    {
        var s = WebUtility.HtmlEncode(text);
        s = Code().Replace(s, "<code>$1</code>");
        s = Bold().Replace(s, "<strong>$1</strong>");
        s = Italic().Replace(s, "<em>$1</em>");
        return s;
    }

    [GeneratedRegex(@"^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$")] private static partial Regex TableSeparator();
    [GeneratedRegex(@"^(#{1,6})\s+(.*)$")] private static partial Regex Heading();
    [GeneratedRegex(@"^[-*•]\s+(.*)$")] private static partial Regex Bullet();
    [GeneratedRegex(@"^\d+[.)]\s+(.*)$")] private static partial Regex Numbered();
    [GeneratedRegex(@"`([^`]+)`")] private static partial Regex Code();
    [GeneratedRegex(@"\*\*(.+?)\*\*")] private static partial Regex Bold();
    [GeneratedRegex(@"(?<![\*\w])\*(?!\s)(.+?)(?<!\s)\*(?![\*\w])")] private static partial Regex Italic();
}
