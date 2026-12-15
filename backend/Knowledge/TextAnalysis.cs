using System.Text.RegularExpressions;

namespace Backend.Knowledge;

/// <summary>Tokenising, stemming, stop words and a small medical synonym table shared by indexing and querying.</summary>
public static class TextAnalysis
{
    private static readonly Regex TokenRx = new(@"[a-z0-9]+(?:\.[0-9]+)?", RegexOptions.Compiled);

    private static readonly HashSet<string> Stop = new(
        ("what was were is are the a an of for in on at to and or with this that his her their its patient patients show me please " +
         "all my our from by be been has have had do did does when which who how latest last previous previously recent recorded record " +
         "find list get give tell about any there much many over during past within visit summarize say said s it as can could would " +
         "should i you we they he she them newest current highest lowest maximum minimum compare")
        .Split(' ').Select(Stem));

    /// <summary>If all words in "all" are present, the words in "add" are treated as present too.</summary>
    private static readonly (string[] all, string[] add)[] Rules =
    {
        (new[] { "bp" }, new[] { "blood", "pressure" }),
        (new[] { "blood", "pressure" }, new[] { "bp" }),
        (new[] { "hba1c" }, new[] { "a1c", "glycated", "hemoglobin" }),
        (new[] { "a1c" }, new[] { "hba1c" }),
        (new[] { "glycated", "hemoglobin" }, new[] { "hba1c", "a1c" }),
        (new[] { "temp" }, new[] { "temperature" }),
        (new[] { "temperature" }, new[] { "temp", "fever" }),
        (new[] { "fever" }, new[] { "temperature" }),
        (new[] { "pulse" }, new[] { "heart", "rate" }),
        (new[] { "heart", "rate" }, new[] { "pulse" }),
        (new[] { "med" }, new[] { "medication", "prescription" }),
        (new[] { "medication" }, new[] { "prescription", "prescribed", "mg" }),
        (new[] { "prescribed" }, new[] { "medication", "prescription", "mg" }),
        (new[] { "prescription" }, new[] { "medication", "prescribed" }),
        (new[] { "mg" }, new[] { "medication", "prescribed" }),
        (new[] { "mcg" }, new[] { "medication", "prescribed" }),
        (new[] { "inhaler" }, new[] { "medication", "prescribed" }),
        (new[] { "tablet" }, new[] { "medication", "prescribed" }),
        (new[] { "sugar" }, new[] { "glucose" }),
        (new[] { "glucose" }, new[] { "sugar" }),
        (new[] { "laboratory" }, new[] { "lab" }),
        (new[] { "lab" }, new[] { "laboratory" }),
        (new[] { "result" }, new[] { "finding" }),
        (new[] { "finding" }, new[] { "result", "lab", "report" }),
        (new[] { "xray" }, new[] { "radiology" }),
        (new[] { "x", "ray" }, new[] { "xray", "radiology" }),
        (new[] { "radiology" }, new[] { "xray" }),
        (new[] { "htn" }, new[] { "hypertension" }),
        (new[] { "ship" }, new[] { "vessel" }),
        (new[] { "vessel" }, new[] { "ship" }),
    };

    public static string Stem(string w)
    {
        if (w.Length > 3 && w.EndsWith("ies")) return w[..^3] + "y";
        if (w.Length > 3 && w.EndsWith('s') && !w.EndsWith("ss") && !w.EndsWith("us") && !w.EndsWith("is")) return w[..^1];
        return w;
    }

    // "mg/dL" is a lab unit, not a medication dose: keep it as one token so it never triggers the "mg" => medication rule
    public static List<string> Tokenize(string text) =>
        TokenRx.Matches(text.ToLowerInvariant().Replace("mg/dl", "mgdl")).Select(m => Stem(m.Value)).ToList();

    public static bool IsStop(string stem) => Stop.Contains(stem);

    /// <summary>Distinct meaningful query words (stop words removed).</summary>
    public static List<string> CoreTerms(string text, IEnumerable<string>? exclude = null)
    {
        var ex = exclude is null ? new HashSet<string>() : new HashSet<string>(exclude);
        return Tokenize(text).Where(t => !IsStop(t) && t.Length > 1 && !ex.Contains(t)).Distinct().ToList();
    }

    /// <summary>Adds synonyms so "blood pressure" and "BP" meet in the middle. Two passes allow chaining.</summary>
    public static HashSet<string> Expand(IEnumerable<string> tokens)
    {
        var set = new HashSet<string>(tokens);
        for (var pass = 0; pass < 2; pass++)
            foreach (var (all, add) in Rules)
                if (all.All(set.Contains))
                    foreach (var a in add) set.Add(a);
        return set;
    }
}
