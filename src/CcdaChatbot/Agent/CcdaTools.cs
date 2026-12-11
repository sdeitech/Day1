using System.ComponentModel;
using System.Text;
using CcdaChatbot.Ccda;
using Microsoft.Extensions.AI;

namespace CcdaChatbot.Agent;

/// <summary>
/// The tools the agent may call to read one patient's C-CDA. The document itself is never
/// pasted into the prompt: the model has to decide which parts to look up for each question,
/// which is what makes this an agent rather than a plain chatbot.
/// </summary>
public sealed class CcdaTools(CcdaDocument doc)
{
    private const int MaxSearchHits = 25;
    internal const int PartChars = 6000;     // roughly 1,500 tokens per get_section call
    private const int SnippetChars = 300;

    public IList<AITool> AsAITools() =>
    [
        AIFunctionFactory.Create(GetPatientDemographics, "get_patient_demographics"),
        AIFunctionFactory.Create(ListSections, "list_sections"),
        AIFunctionFactory.Create(GetSection, "get_section"),
        AIFunctionFactory.Create(SearchRecord, "search_record"),
    ];

    [Description("Gets the patient's demographics (name, date of birth, sex, race, ethnicity, language, address, phone) and the document's title, date, author and organization.")]
    public string GetPatientDemographics()
    {
        var p = doc.Patient;
        var sb = new StringBuilder();
        sb.AppendLine($"Name: {p.Name}");
        Line(sb, "Date of birth", p.BirthDate);
        Line(sb, "Sex", p.Gender);
        Line(sb, "Race", p.Race);
        Line(sb, "Ethnicity", p.Ethnicity);
        Line(sb, "Preferred language", p.Language);
        Line(sb, "Address", p.Address);
        Line(sb, "Phone", p.Phone);
        sb.AppendLine();
        sb.AppendLine($"Document: {doc.Title}");
        Line(sb, "Document date", doc.DocumentDate);
        Line(sb, "Author", doc.Author);
        Line(sb, "Organization", doc.Organization);
        return sb.ToString().TrimEnd();
    }

    [Description("Lists every section in the C-CDA with its key, title and how many entries it has. Call this first when you are not sure which section holds the answer.")]
    public string ListSections() =>
        string.Join('\n', doc.Sections.Select(s =>
        {
            if (s.Lines.Length == 0) return $"{s.Key} | {s.Title} | empty";
            var parts = SplitIntoParts(s.Lines).Count;
            return $"{s.Key} | {s.Title} | {s.Lines.Length} line(s){(parts > 1 ? $", long: read in {parts} parts" : "")}";
        }));

    [Description("Gets one C-CDA section: its narrative (what a clinician reads) and the codes in its structured entries. Long sections, such as clinical notes, come in parts; the reply says when there are more.")]
    public string GetSection(
        [Description("The section key from list_sections, such as medications, allergies, problems, results, vital_signs, immunizations, procedures, encounters, plan_of_treatment, social_history. A title or LOINC code also works.")]
        string section,
        [Description("Which part to read when the section is long. Starts at 1.")]
        int part = 1)
    {
        var match = FindSection(section);
        if (match is null)
            return $"No section matches \"{section}\". Available sections: {string.Join(", ", doc.Sections.Select(s => s.Key))}.";

        var parts = SplitIntoParts(match.Lines);
        if (part < 1 || part > parts.Count)
            return $"Section {match.Key} has {parts.Count} part(s); ask for a part from 1 to {parts.Count}.";

        var sb = new StringBuilder();
        var partLabel = parts.Count > 1 ? $", part {part} of {parts.Count}" : "";
        sb.AppendLine($"Section: {match.Title} (key {match.Key}, LOINC {match.Code}{partLabel})");
        sb.AppendLine(parts[part - 1].Length > 0 ? parts[part - 1] : "(this section has no narrative text)");

        if (part == 1 && match.CodedItems.Count > 0)
        {
            sb.AppendLine();
            sb.AppendLine("Codes in the structured entries:");
            foreach (var c in match.CodedItems)
                sb.AppendLine($"- {c.Display} = {c.System} {c.Code}");
        }
        if (part < parts.Count)
        {
            sb.AppendLine();
            sb.AppendLine($"(The section continues. Call get_section with part={part + 1} to read on, or use search_record to find something specific.)");
        }
        return sb.ToString().TrimEnd();
    }

    [Description("Searches the whole C-CDA for a word or phrase (a drug, a condition, a lab test...) and returns every matching line with the section it is in. Use it when the answer could be in more than one section.")]
    public string SearchRecord(
        [Description("The word or phrase to look for, for example \"metformin\", \"penicillin\" or \"A1c\". Not case sensitive.")]
        string query)
    {
        var terms = query.Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        if (terms.Length == 0) return "Give a word or phrase to search for.";

        var hits = new List<string>();
        foreach (var s in doc.Sections)
        {
            var lines = s.Lines.Concat(s.CodedItems.Select(c => $"{c.Display} ({c.System} {c.Code})"));
            foreach (var line in lines)
            {
                if (terms.All(t => line.Contains(t, StringComparison.OrdinalIgnoreCase)))
                    hits.Add($"[{s.Key}] {Snippet(line, terms[0])}");
            }
        }

        if (hits.Count == 0) return $"Nothing in the C-CDA mentions \"{query}\".";
        var shown = hits.Distinct().Take(MaxSearchHits).ToList();
        var more = hits.Count > shown.Count ? $"\n({hits.Count - shown.Count} more matches not shown; narrow the search.)" : "";
        return string.Join('\n', shown) + more;
    }

    /// <summary>
    /// Splits a section into parts of about <see cref="PartChars"/> characters, on line breaks
    /// where possible, so one tool call never hands the model a whole set of clinical notes.
    /// </summary>
    internal static List<string> SplitIntoParts(IEnumerable<string> lines)
    {
        var parts = new List<string>();
        var current = new StringBuilder();
        foreach (var line in lines)
        {
            for (var start = 0; start < line.Length; start += PartChars)
            {
                var piece = line.Substring(start, Math.Min(PartChars, line.Length - start));
                if (current.Length > 0 && current.Length + piece.Length + 1 > PartChars)
                {
                    parts.Add(current.ToString());
                    current.Clear();
                }
                if (current.Length > 0) current.Append('\n');
                current.Append(piece);
            }
        }
        if (current.Length > 0 || parts.Count == 0) parts.Add(current.ToString());
        return parts;
    }

    /// <summary>A long line (a paragraph of notes) cut down to the text around the match.</summary>
    private static string Snippet(string line, string term)
    {
        if (line.Length <= SnippetChars) return line;
        var at = Math.Max(0, line.IndexOf(term, StringComparison.OrdinalIgnoreCase));
        var start = Math.Clamp(at - SnippetChars / 2, 0, line.Length - SnippetChars);
        return (start > 0 ? "…" : "") + line.Substring(start, SnippetChars) + (start + SnippetChars < line.Length ? "…" : "");
    }

    private CcdaSection? FindSection(string wanted)
    {
        var w = wanted.Trim();
        return doc.Sections.FirstOrDefault(s => s.Key.Equals(w, StringComparison.OrdinalIgnoreCase))
            ?? doc.Sections.FirstOrDefault(s => s.Code.Equals(w, StringComparison.OrdinalIgnoreCase))
            ?? doc.Sections.FirstOrDefault(s => s.Title.Equals(w, StringComparison.OrdinalIgnoreCase))
            ?? doc.Sections.FirstOrDefault(s => s.Key.Replace('_', ' ').Contains(w.Replace('_', ' '), StringComparison.OrdinalIgnoreCase))
            ?? doc.Sections.FirstOrDefault(s => s.Title.Contains(w, StringComparison.OrdinalIgnoreCase));
    }

    private static void Line(StringBuilder sb, string label, string? value)
    {
        if (!string.IsNullOrWhiteSpace(value)) sb.AppendLine($"{label}: {value}");
    }
}
