using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace CcdaChatbot.Ccda;

public sealed class CcdaParseException(string message) : Exception(message);

/// <summary>
/// Reads a C-CDA (HL7 CDA R2) document. It keeps each section's narrative, which is what a
/// clinician reads, and the codes from its structured entries, so the model can answer
/// both "what is she taking?" and "what is the RxNorm code for it?".
/// </summary>
public static partial class CcdaParser
{
    private static readonly XNamespace H = "urn:hl7-org:v3";
    private static readonly XNamespace Sdtc = "urn:hl7-org:sdtc";

    // LOINC section code -> the short name the agent's tools use.
    private static readonly Dictionary<string, string> SectionKeys = new()
    {
        ["48765-2"] = "allergies",
        ["10160-0"] = "medications",
        ["11450-4"] = "problems",
        ["46240-8"] = "encounters",
        ["11369-6"] = "immunizations",
        ["8716-3"] = "vital_signs",
        ["29762-2"] = "social_history",
        ["47519-4"] = "procedures",
        ["46264-8"] = "medical_equipment",
        ["30954-2"] = "results",
        ["47420-5"] = "functional_status",
        ["51848-0"] = "assessment",
        ["18776-5"] = "plan_of_treatment",
        ["61146-7"] = "goals",
        ["75310-3"] = "health_concerns",
        ["42349-1"] = "reason_for_referral",
        ["10190-7"] = "mental_status",
        ["85847-2"] = "care_team",
        ["11488-4"] = "notes",
        ["48768-6"] = "insurance",
        ["10157-6"] = "family_history",
        ["11348-0"] = "past_medical_history",
        ["10164-2"] = "history_of_present_illness",
        ["29545-1"] = "physical_exam",
        ["10187-3"] = "review_of_systems",
        ["46239-0"] = "chief_complaint",
        ["10154-3"] = "chief_complaint",
        ["29299-5"] = "reason_for_visit",
        ["8648-8"] = "hospital_course",
        ["11535-2"] = "discharge_diagnosis",
        ["10183-2"] = "discharge_medications",
        ["69730-0"] = "instructions",
        ["42348-3"] = "advance_directives",
    };

    private static readonly Dictionary<string, string> CodeSystems = new()
    {
        ["2.16.840.1.113883.6.88"] = "RxNorm",
        ["2.16.840.1.113883.6.96"] = "SNOMED CT",
        ["2.16.840.1.113883.6.1"] = "LOINC",
        ["2.16.840.1.113883.6.90"] = "ICD-10-CM",
        ["2.16.840.1.113883.6.4"] = "ICD-10-PCS",
        ["2.16.840.1.113883.6.12"] = "CPT",
        ["2.16.840.1.113883.6.285"] = "HCPCS",
        ["2.16.840.1.113883.12.292"] = "CVX",
        ["2.16.840.1.113883.4.9"] = "UNII",
        ["2.16.840.1.113883.6.238"] = "CDC Race & Ethnicity",
        ["2.16.840.1.113883.5.4"] = "HL7 ActCode",
        ["2.16.840.1.113883.6.259"] = "HL7 Facility Type",
        ["2.16.840.1.113883.3.26.1.1"] = "NCI Thesaurus",
    };

    public static CcdaDocument Parse(Stream xml)
    {
        XDocument doc;
        try
        {
            // An uploaded file is untrusted: no DTDs and no external entities (XXE).
            var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null };
            using var reader = XmlReader.Create(xml, settings);
            doc = XDocument.Load(reader);
        }
        catch (XmlException ex)
        {
            throw new CcdaParseException($"The file is not valid XML: {ex.Message}");
        }

        var root = doc.Root;
        if (root is null || root.Name != H + "ClinicalDocument")
            throw new CcdaParseException("The file is XML but not a C-CDA: its root element is not an HL7 ClinicalDocument.");

        var sections = root
            .Elements(H + "component").Elements(H + "structuredBody")
            .Elements(H + "component").Elements(H + "section")
            .Select(ReadSection)
            .ToList();

        if (sections.Count == 0)
            throw new CcdaParseException("The C-CDA has no structured body sections to read.");

        MakeKeysUnique(sections);

        var org = root.Element(H + "custodian")?.Descendants(H + "representedCustodianOrganization").Elements(H + "name").FirstOrDefault()?.Value;
        var author = root.Elements(H + "author").Descendants(H + "assignedPerson").Elements(H + "name").FirstOrDefault();

        return new CcdaDocument
        {
            Title = Clean(root.Element(H + "title")?.Value) is { Length: > 0 } t ? t : "Clinical document",
            DocumentDate = FormatDate(root.Element(H + "effectiveTime")?.Attribute("value")?.Value),
            Author = author is null ? null : PersonName(author),
            Organization = Clean(org),
            Patient = ReadPatient(root),
            Sections = sections,
        };
    }

    private static CcdaPatient ReadPatient(XElement root)
    {
        var role = root.Element(H + "recordTarget")?.Element(H + "patientRole")
            ?? throw new CcdaParseException("The C-CDA has no patient (recordTarget/patientRole).");
        var patient = role.Element(H + "patient");

        var addr = role.Element(H + "addr");
        string? address = addr is null
            ? null
            : Clean(string.Join(", ", addr.Elements().Select(e => e.Value.Trim()).Where(v => v.Length > 0)));

        var phone = role.Elements(H + "telecom").Select(t => t.Attribute("value")?.Value)
            .FirstOrDefault(v => v is not null && v.StartsWith("tel:", StringComparison.OrdinalIgnoreCase));

        return new CcdaPatient(
            Name: patient?.Element(H + "name") is { } n ? PersonName(n) : "Unknown patient",
            BirthDate: FormatDate(patient?.Element(H + "birthTime")?.Attribute("value")?.Value),
            Gender: CodeText(patient?.Element(H + "administrativeGenderCode")),
            Race: CodeText(patient?.Element(H + "raceCode")),
            Ethnicity: CodeText(patient?.Element(H + "ethnicGroupCode")),
            Language: patient?.Element(H + "languageCommunication")?.Element(H + "languageCode")?.Attribute("code")?.Value,
            Address: address,
            Phone: phone?[4..]);
    }

    private static CcdaSection ReadSection(XElement section)
    {
        var code = section.Element(H + "code")?.Attribute("code")?.Value ?? "";
        var title = Clean(section.Element(H + "title")?.Value) ?? "";
        if (title.Length == 0) title = section.Element(H + "code")?.Attribute("displayName")?.Value ?? "Untitled section";

        var key = SectionKeys.TryGetValue(code, out var known) ? known : Slug(title);
        var narrative = section.Element(H + "text") is { } text ? RenderNarrative(text) : "";

        var coded = section.Elements(H + "entry")
            .Descendants()
            .Where(e => e.Name == H + "code" || e.Name == H + "value" || e.Name == H + "translation")
            .Select(ToCodedItem)
            .OfType<CodedItem>()
            .DistinctBy(c => (c.System, c.Code))
            .Take(80)
            .ToList();

        if (narrative.Length == 0 && section.Attribute("nullFlavor") is not null)
            narrative = "(no information)";

        return new CcdaSection(key, code, title, narrative, coded);
    }

    private static CodedItem? ToCodedItem(XElement e)
    {
        var code = e.Attribute("code")?.Value;
        var display = e.Attribute("displayName")?.Value;
        if (string.IsNullOrWhiteSpace(code) || string.IsNullOrWhiteSpace(display)) return null;

        var oid = e.Attribute("codeSystem")?.Value ?? "";
        var system = e.Attribute("codeSystemName")?.Value
            ?? (CodeSystems.TryGetValue(oid, out var name) ? name : oid);
        return new CodedItem(display.Trim(), code.Trim(), system);
    }

    // ---- Narrative <text> rendering ---------------------------------------------------

    /// <summary>Flattens a section's narrative to lines. Table rows become "Header: value; Header: value".</summary>
    internal static string RenderNarrative(XElement text)
    {
        var sb = new StringBuilder();
        RenderBlock(text, sb);
        var lines = sb.ToString().Split('\n')
            .Select(l => Whitespace().Replace(l, " ").Trim())
            .Where(l => l.Length > 0);
        return string.Join('\n', lines);
    }

    private static void RenderBlock(XElement el, StringBuilder sb)
    {
        foreach (var node in el.Nodes())
        {
            switch (node)
            {
                case XText t:
                    sb.Append(t.Value);
                    break;
                case XElement child when child.Name.LocalName == "table":
                    sb.Append('\n');
                    RenderTable(child, sb);
                    break;
                case XElement child when child.Name.LocalName == "list":
                    sb.Append('\n');
                    foreach (var item in child.Elements(H + "item"))
                    {
                        sb.Append("- ");
                        RenderBlock(item, sb);
                        sb.Append('\n');
                    }
                    break;
                case XElement child when child.Name.LocalName is "br":
                    sb.Append('\n');
                    break;
                case XElement child when child.Name.LocalName is "paragraph" or "caption":
                    sb.Append('\n');
                    RenderBlock(child, sb);
                    sb.Append('\n');
                    break;
                case XElement child:
                    RenderBlock(child, sb);
                    break;
            }
        }
    }

    private static void RenderTable(XElement table, StringBuilder sb)
    {
        var rows = table.Descendants(H + "tr").ToList();
        var headerRow = table.Element(H + "thead")?.Element(H + "tr")
            ?? rows.FirstOrDefault(r => r.Elements(H + "th").Any() && !r.Elements(H + "td").Any());
        var headers = headerRow?.Elements(H + "th").Select(InlineText).ToList() ?? [];

        foreach (var row in rows.Where(r => r != headerRow))
        {
            var cells = row.Elements().Where(c => c.Name == H + "td" || c.Name == H + "th").Select(InlineText).ToList();
            if (cells.All(c => c.Length == 0)) continue;

            // Empty cells are dropped: EHR exports often repeat blank columns on every row.
            var parts = cells.Select((value, i) =>
                    value.Length == 0 ? "" :
                    i < headers.Count && headers[i].Length > 0 ? $"{headers[i]}: {value}" : value)
                .Where(p => p.Length > 0);
            sb.Append("- ").Append(string.Join("; ", parts)).Append('\n');
        }
    }

    private static string InlineText(XElement el) =>
        Whitespace().Replace(string.Concat(el.DescendantNodes().OfType<XText>().Select(t => t.Value + " ")), " ").Trim();

    // ---- Small helpers ----------------------------------------------------------------

    private static string PersonName(XElement name)
    {
        var given = name.Elements(H + "given").Select(g => g.Value.Trim());
        var family = name.Elements(H + "family").Select(f => f.Value.Trim());
        var full = string.Join(' ', given.Concat(family).Where(p => p.Length > 0));
        return full.Length > 0 ? full : Clean(name.Value) ?? "Unknown";
    }

    private static string? CodeText(XElement? code) =>
        code?.Attribute("displayName")?.Value
        ?? code?.Attribute("code")?.Value switch { "F" => "Female", "M" => "Male", "UN" => "Undifferentiated", var c => c };

    /// <summary>HL7 timestamps (YYYYMMDD[HHMM...]) to "1970-06-01".</summary>
    internal static string? FormatDate(string? hl7)
    {
        if (string.IsNullOrWhiteSpace(hl7) || hl7.Length < 4) return null;
        var digits = new string(hl7.TakeWhile(char.IsDigit).ToArray());
        return digits.Length switch
        {
            >= 8 when DateTime.TryParseExact(digits[..8], "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) => d.ToString("yyyy-MM-dd"),
            >= 6 => $"{digits[..4]}-{digits[4..6]}",
            _ => digits[..4],
        };
    }

    private static string? Clean(string? s) => s is null ? null : Whitespace().Replace(s, " ").Trim();

    private static string Slug(string title) =>
        Regex.Replace(title.ToLowerInvariant().Replace("section", ""), "[^a-z0-9]+", "_").Trim('_') is { Length: > 0 } s ? s : "section";

    private static void MakeKeysUnique(List<CcdaSection> sections)
    {
        var seen = new Dictionary<string, int>();
        for (var i = 0; i < sections.Count; i++)
        {
            var key = sections[i].Key;
            seen[key] = seen.TryGetValue(key, out var n) ? n + 1 : 1;
            if (seen[key] > 1) sections[i] = sections[i] with { Key = $"{key}_{seen[key]}" };
        }
    }

    [GeneratedRegex(@"\s+")]
    private static partial Regex Whitespace();
}
