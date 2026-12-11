using CcdaChatbot.Agent;

namespace CcdaChatbot.Tests;

public class CcdaToolsTests
{
    private readonly CcdaTools _tools = new(Samples.KatherineJones());

    [Fact]
    public void Exposes_four_tools_with_the_names_the_prompt_uses()
    {
        var names = _tools.AsAITools().Select(t => t.Name).ToList();
        Assert.Equal(["get_patient_demographics", "list_sections", "get_section", "search_record"], names);
    }

    [Theory]
    [InlineData("medications")]
    [InlineData("MEDICATIONS")]
    [InlineData("10160-0")]
    [InlineData("medication")]
    public void Get_section_finds_a_section_by_key_title_or_loinc(string wanted)
    {
        var text = _tools.GetSection(wanted);
        Assert.Contains("Tylenol 500mg", text);
        Assert.Contains("RxNorm", text);
    }

    [Fact]
    public void Get_section_lists_the_real_keys_when_nothing_matches()
    {
        var text = _tools.GetSection("dental history");
        Assert.Contains("No section matches", text);
        Assert.Contains("medications", text);
    }

    [Fact]
    public void Search_finds_a_term_and_names_its_section()
    {
        var text = _tools.SearchRecord("tylenol");
        Assert.Contains("[medications]", text);
    }

    [Fact]
    public void Search_says_so_when_nothing_matches()
    {
        Assert.Contains("Nothing in the C-CDA mentions", _tools.SearchRecord("zzzz-not-there"));
    }

    [Fact]
    public void List_sections_shows_every_section_once()
    {
        var lines = _tools.ListSections().Split('\n');
        Assert.Equal(Samples.KatherineJones().Sections.Count, lines.Length);
        Assert.Contains(lines, l => l.StartsWith("medications |"));
    }

    [Fact]
    public void Splits_a_long_section_into_parts_without_losing_text()
    {
        var lines = Enumerable.Range(1, 400).Select(i => $"Note line {i}: " + new string('x', 60)).ToList();
        lines.Add(new string('y', CcdaTools.PartChars * 2 + 10)); // one paragraph longer than two parts

        var parts = CcdaTools.SplitIntoParts(lines);

        Assert.True(parts.Count > 3);
        Assert.All(parts, p => Assert.True(p.Length <= CcdaTools.PartChars));
        Assert.Equal(string.Concat(lines), string.Concat(parts).Replace("\n", ""));
    }

    [Fact]
    public void A_short_section_is_one_part_with_no_continuation_note()
    {
        var text = _tools.GetSection("medications");
        Assert.DoesNotContain("part 1 of", text);
        Assert.DoesNotContain("section continues", text);
    }

    [Fact]
    public void Asking_for_a_part_that_does_not_exist_says_how_many_there_are()
    {
        Assert.Contains("has 1 part(s)", _tools.GetSection("medications", part: 5));
    }

    [Fact]
    public void Demographics_include_name_and_birth_date()
    {
        var text = _tools.GetPatientDemographics();
        Assert.Contains("Katherine", text);
        Assert.Contains("Date of birth: 1970-06-01", text);
    }
}
