using System.Globalization;
using System.Text.RegularExpressions;

namespace Backend.Advisor;

/// <summary>One piece of evidence. The agent may use it only if the source is authorised and the user's role may see it.</summary>
public record Evidence(string Id, string Source, string Title, string Date, string Text, Dictionary<string, double> Values, bool Authorised = true, string? OnlyRole = null)
{
    public bool Usable(string role) => Authorised && (OnlyRole == null || OnlyRole == role);
    public string? Blocked(string role) => !Authorised ? "Source is not on the authorised list" : OnlyRole != null && OnlyRole != role ? $"Restricted to the {OnlyRole} role" : null;
}

/// <summary>A number computed by code. It is defined by its formula, so anyone can recompute it from the evidence.</summary>
public record Figure(string Id, string Label, string Formula, double Value, string Unit, string Display, string Worked, List<string> Inputs);

/// <summary>Narrative only: numbers appear as {F1} placeholders that code fills in.</summary>
public record Claim(string Section, string Template, List<string> Cites, string Text = "", List<string>? Figures = null);
public record RejectedClaim(string Text, List<string> Cites, string Reason);
public record Step(int No, string Tool, string Detail, List<string> Evidence);

public class Library
{
    public Dictionary<string, Evidence> Items { get; } = new();
    public Evidence Add(Evidence e) { Items[e.Id] = e; return e; }
}

/// <summary>Arithmetic over [Evidence.field] and [F1] references: + - * / ( ) max(a,b) min(a,b). The only way a figure gets a value.</summary>
public static class Formula
{
    public static double Eval(string text, Func<string, double> lookup)
    {
        int i = 0;
        void Skip() { while (i < text.Length && text[i] == ' ') i++; }
        bool Take(char c) { Skip(); if (i < text.Length && text[i] == c) { i++; return true; } return false; }
        double Sum() { var v = Product(); while (true) { if (Take('+')) v += Product(); else if (Take('-')) v -= Product(); else return v; } }
        double Product() { var v = Atom(); while (true) { if (Take('*')) v *= Atom(); else if (Take('/')) { var d = Atom(); v = d == 0 ? 0 : v / d; } else return v; } }
        double Atom()
        {
            Skip();
            if (Take('-')) return -Atom();
            if (Take('(')) { var v = Sum(); Take(')'); return v; }
            if (Take('[')) { var end = text.IndexOf(']', i); var key = text[i..end]; i = end + 1; return lookup(key); }
            if (text.AsSpan(i).StartsWith("max(") || text.AsSpan(i).StartsWith("min("))
            {
                bool max = text[i + 1] == 'a'; i += 4;
                var a = Sum(); Take(','); var b = Sum(); Take(')');
                return max ? Math.Max(a, b) : Math.Min(a, b);
            }
            int s = i; while (i < text.Length && (char.IsDigit(text[i]) || text[i] == '.')) i++;
            if (s == i) throw new FormatException($"Bad formula: {text}");
            return double.Parse(text[s..i], CultureInfo.InvariantCulture);
        }
        var result = Sum(); Skip();
        if (i != text.Length) throw new FormatException($"Bad formula: {text}");
        return result;
    }
}

/// <summary>Collects figures, claims and the tool trace of one agent run.</summary>
public class Workspace(Library library, string role)
{
    public Library Library { get; } = library;
    public string Role { get; } = role;
    public List<Figure> Figures { get; } = new();
    public List<Claim> Claims { get; } = new();
    public List<RejectedClaim> Rejected { get; } = new();
    public List<Step> Trace { get; } = new();
    readonly Dictionary<string, Figure> _byId = new();

    public void Log(string tool, string detail, IEnumerable<string>? evidence = null) =>
        Trace.Add(new(Trace.Count + 1, tool, detail, evidence?.Distinct().Take(12).ToList() ?? new()));

    double Lookup(string key, List<string>? inputs)
    {
        if (_byId.TryGetValue(key, out var f)) { inputs?.AddRange(f.Inputs); return f.Value; }
        var dot = key.LastIndexOf('.');
        var ev = Library.Items[key[..dot]];
        if (!ev.Usable(Role)) throw new InvalidOperationException($"Evidence {ev.Id} is not authorised for this role");
        inputs?.Add(ev.Id);
        return ev.Values[key[(dot + 1)..]];
    }

    /// <summary>Returns the new figure's id, so later formulas and claims can refer to it.</summary>
    public string Fig(string label, string formula, string unit)
    {
        var inputs = new List<string>();
        var value = Math.Round(Formula.Eval(formula, k => Lookup(k, inputs)), 4);
        var worked = Regex.Replace(formula, @"\[([^\]]+)\]", m => Lookup(m.Groups[1].Value, null).ToString("0.####", CultureInfo.InvariantCulture));
        var id = "F" + (Figures.Count + 1);
        var fig = new Figure(id, label, formula, value, unit, Format(value, unit), worked, inputs.Distinct().ToList());
        Figures.Add(fig); _byId[id] = fig;
        return id;
    }
    public double Value(string figureId) => _byId[figureId].Value;

    public static string Format(double v, string unit) => unit switch
    {
        "INR" => (v < 0 ? "-₹" : "₹") + Math.Abs(v).ToString("#,0", CultureInfo.InvariantCulture),
        "USD" => (v < 0 ? "-$" : "$") + Math.Abs(v).ToString("#,0", CultureInfo.InvariantCulture),
        "%" => v.ToString("0.#", CultureInfo.InvariantCulture) + "%",
        "" => v.ToString("0.#", CultureInfo.InvariantCulture),
        _ => v.ToString("0.#", CultureInfo.InvariantCulture) + " " + unit
    };

    /// <summary>A claim is kept only when it passes the checker; otherwise it is listed as rejected with the reason.</summary>
    public bool Say(string section, string template, params string[] cites)
    {
        var reason = ClaimChecker.Check(template, cites, Role, Library, _byId);
        if (reason != null) { Rejected.Add(new(template, cites.ToList(), reason)); return false; }
        var figs = Regex.Matches(template, @"\{(F\d+)\}").Select(m => m.Groups[1].Value).Distinct().ToList();
        var text = Regex.Replace(template, @"\{(F\d+)\}", m => _byId[m.Groups[1].Value].Display);
        var all = cites.Concat(figs.SelectMany(f => _byId[f].Inputs)).Distinct().ToList();
        Claims.Add(new(section, template, all, text, figs));
        return true;
    }
}

public static class ClaimChecker
{
    static readonly HashSet<string> Stop = new("the and for with from that this are was were has have its their than not but all any will can per our your into over more less".Split(' '));
    static IEnumerable<string> Words(string s) => Regex.Matches(s.ToLowerInvariant(), "[a-z]{3,}").Select(m => m.Value.TrimEnd('s')).Where(w => !Stop.Contains(w));
    static IEnumerable<string> Numbers(string s) => Regex.Matches(s, @"\d[\d,]*(?:\.\d+)?").Select(m => m.Value.Replace(",", "").TrimEnd('.'));

    /// <summary>null = supported. Checks citations, authorisation, numbers and wording overlap. It cannot judge meaning.</summary>
    public static string? Check(string template, IReadOnlyList<string> cites, string role, Library lib, IReadOnlyDictionary<string, Figure>? figures = null)
    {
        var used = Regex.Matches(template, @"\{(F\d+)\}").Select(m => m.Groups[1].Value).ToList();
        if (cites.Count == 0 && used.Count == 0) return "No evidence is cited";
        foreach (var f in used) if (figures == null || !figures.ContainsKey(f)) return $"Figure {f} does not exist";
        foreach (var id in cites)
        {
            if (!lib.Items.TryGetValue(id, out var e)) return $"Citation {id} does not resolve to any evidence";
            if (e.Blocked(role) is { } why) return $"{id}: {why}";
        }
        var docs = cites.Select(id => lib.Items[id]).ToList();
        var allowed = docs.SelectMany(d => Numbers(d.Title + " " + d.Text + " " + d.Date)
            .Concat(d.Values.Values.Select(v => v.ToString("0.####", CultureInfo.InvariantCulture)))).ToHashSet();
        var bare = Regex.Replace(template, @"\{F\d+\}|\b[A-Z]{1,5}-?\d+\b", " ");
        foreach (var n in Numbers(bare)) if (!allowed.Contains(n)) return $"The number {n} is not in the cited evidence and was not computed by code";
        if (used.Count == 0)
        {
            var source = docs.SelectMany(d => Words(d.Title + " " + d.Text)).ToHashSet();
            var words = Words(template).Distinct().ToList();
            if (words.Count == 0 || words.Count(source.Contains) * 2 < words.Count) return "The cited evidence does not say this (too little of the wording is found in it)";
        }
        return null;
    }
}
