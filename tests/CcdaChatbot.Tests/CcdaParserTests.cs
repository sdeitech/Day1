using System.Text;
using CcdaChatbot.Ccda;

namespace CcdaChatbot.Tests;

public class CcdaParserTests
{
    [Fact]
    public void Reads_the_patient_from_the_header()
    {
        var doc = Samples.KatherineJones();

        Assert.Contains("Katherine", doc.Patient.Name);
        Assert.Contains("Madison", doc.Patient.Name);
        Assert.Equal("1970-06-01", doc.Patient.BirthDate);
        Assert.Equal("Female", doc.Patient.Gender);
    }

    [Fact]
    public void Gives_known_sections_their_short_keys()
    {
        var keys = Samples.KatherineJones().Sections.Select(s => s.Key).ToList();

        Assert.Contains("medications", keys);
        Assert.Contains("allergies", keys);
        Assert.Contains("problems", keys);
        Assert.Contains("results", keys);
        Assert.Equal(keys.Count, keys.Distinct().Count());
    }

    [Fact]
    public void Turns_narrative_table_rows_into_labelled_lines()
    {
        var meds = Samples.KatherineJones().Sections.Single(s => s.Key == "medications");

        Assert.Contains(meds.Lines, l => l.Contains("Medication: Tylenol 500mg") && l.Contains("Directions: As needed for 10 days"));
        Assert.Equal(3, meds.Lines.Length);
    }

    [Fact]
    public void Leaves_out_empty_table_cells()
    {
        const string xml = """
            <ClinicalDocument xmlns="urn:hl7-org:v3"><title>t</title>
              <recordTarget><patientRole><patient><name><given>A</given><family>B</family></name></patient></patientRole></recordTarget>
              <component><structuredBody><component><section><code code="10160-0"/><title>Medications</title><text>
                <table><thead><tr><th>Medication</th><th>Notes</th><th>Status</th></tr></thead>
                <tbody><tr><td>Metformin 500 MG</td><td></td><td>Active</td></tr></tbody></table>
              </text></section></component></structuredBody></component>
            </ClinicalDocument>
            """;

        var line = Assert.Single(Parse(xml).Sections.Single().Lines);

        Assert.Equal("- Medication: Metformin 500 MG; Status: Active", line);
    }

    [Fact]
    public void Collects_codes_from_structured_entries_with_readable_system_names()
    {
        var meds = Samples.KatherineJones().Sections.Single(s => s.Key == "medications");

        Assert.Contains(meds.CodedItems, c => c.System == "RxNorm");
    }

    [Fact]
    public void Rejects_xml_that_is_not_a_clinical_document()
    {
        var ex = Assert.Throws<CcdaParseException>(() => Parse("<note><to>someone</to></note>"));
        Assert.Contains("not a C-CDA", ex.Message);
    }

    [Fact]
    public void Rejects_a_file_that_is_not_xml()
    {
        Assert.Throws<CcdaParseException>(() => Parse("name,dob\nJane,1970-01-01"));
    }

    [Fact]
    public void Refuses_a_dtd_so_external_entities_cannot_be_read()
    {
        const string xxe = """
            <?xml version="1.0"?>
            <!DOCTYPE ClinicalDocument [ <!ENTITY secret SYSTEM "file:///c:/windows/win.ini"> ]>
            <ClinicalDocument xmlns="urn:hl7-org:v3"><title>&secret;</title></ClinicalDocument>
            """;
        Assert.Throws<CcdaParseException>(() => Parse(xxe));
    }

    [Theory]
    [InlineData("19700601", "1970-06-01")]
    [InlineData("20150622103000-0500", "2015-06-22")]
    [InlineData("201506", "2015-06")]
    [InlineData("2015", "2015")]
    [InlineData("", null)]
    public void Formats_hl7_dates(string hl7, string? expected) =>
        Assert.Equal(expected, CcdaParser.FormatDate(hl7));

    private static CcdaDocument Parse(string xml) => CcdaParser.Parse(new MemoryStream(Encoding.UTF8.GetBytes(xml)));
}
