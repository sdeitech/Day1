using System.Text.RegularExpressions;

namespace Backend.Extraction;

/// <summary>One adapter per input form. Each turns its own quirks into the same NormalizedDocument.
/// Images are represented by their OCR text (dummy data); a real OCR engine would sit inside the adapter.</summary>
public interface IDocumentAdapter
{
    string Channel { get; }
    string Name { get; }
    string Version { get; }
    NormalizedDocument Normalize(string raw, double? ocrQuality);
}

public abstract class AdapterBase : IDocumentAdapter
{
    public abstract string Channel { get; }
    public abstract string Name { get; }
    public virtual string Version => "1.0";
    protected abstract double DefaultQuality { get; }
    protected virtual string Clean(string text, List<string> notes, List<string> corrected) => text;

    public NormalizedDocument Normalize(string raw, double? ocrQuality)
    {
        var notes = new List<string>(); var corrected = new List<string>();
        var text = Regex.Replace(raw.Replace("\r\n", "\n"), @"[ \t]+", " ").Trim();
        text = Clean(text, notes, corrected);
        return new(Channel, Name, Version, text, ocrQuality ?? DefaultQuality, notes, corrected);
    }

    /// <summary>Common OCR confusions (O/0, l/1) inside numbers and words. Every change is reported so the gate can flag it.</summary>
    protected static string FixOcr(string text, List<string> notes, List<string> corrected)
    {
        string Fix(string token, string to) { if (to != token) { notes.Add($"OCR correction: '{token}' read as '{to}'"); corrected.Add(to); } return to; }
        text = Regex.Replace(text, @"\b\d[\dOoIl]*(?=\s?(mg|mcg|ml|g|days?)\b)", m => Fix(m.Value, Regex.Replace(Regex.Replace(m.Value, "[Oo]", "0"), "[Il]", "1")));
        text = Regex.Replace(text, @"\b[A-Za-z]+1[A-Za-z]+\b", m => Fix(m.Value, m.Value.Replace('1', 'l')));
        return text;
    }
}

public class DigitalAdapter : AdapterBase
{
    public override string Channel => "digital";
    public override string Name => "DigitalDocumentAdapter";
    protected override double DefaultQuality => 0.99;
}

public class ScannedAdapter : AdapterBase
{
    public override string Channel => "scanned";
    public override string Name => "ScannedCopyAdapter";
    protected override double DefaultQuality => 0.93;
    protected override string Clean(string text, List<string> notes, List<string> corrected) => FixOcr(text, notes, corrected);
}

public class PhotoAdapter : AdapterBase
{
    public override string Channel => "photo";
    public override string Name => "PhotoAdapter";
    protected override double DefaultQuality => 0.88;
    protected override string Clean(string text, List<string> notes, List<string> corrected)
    {
        if (Regex.IsMatch(text, @"-\n\s*[a-z]")) { text = Regex.Replace(text, @"-\n\s*(?=[a-z])", ""); notes.Add("Rejoined words split across lines"); }
        if (text.Contains("[glare]")) { text = text.Replace("[glare]", " "); notes.Add("Glare hides part of the photo"); }
        return FixOcr(text, notes, corrected);
    }
}

public class HandwrittenAdapter : AdapterBase
{
    public override string Channel => "handwritten";
    public override string Name => "HandwrittenNoteAdapter";
    protected override double DefaultQuality => 0.85;
    static readonly (string pattern, string meaning)[] Shorthand =
    {
        (@"\bOD\b", "once daily"), (@"\bBD\b", "twice daily"), (@"\bTDS\b", "three times daily"), (@"\bQDS\b", "four times daily")
    };
    protected override string Clean(string text, List<string> notes, List<string> corrected)
    {
        foreach (var (p, meaning) in Shorthand)
            if (Regex.IsMatch(text, p)) { text = Regex.Replace(text, p, meaning); notes.Add($"Expanded shorthand to '{meaning}'"); }
        text = Regex.Replace(text, @"x\s*(\d+)/7\b", m => { notes.Add($"Expanded '{m.Value}' to days"); return $"for {m.Groups[1].Value} days"; });
        text = Regex.Replace(text, @"x\s*(\d+)/52\b", m => { notes.Add($"Expanded '{m.Value}' to days"); return $"for {int.Parse(m.Groups[1].Value) * 7} days"; });
        return text;
    }
}
