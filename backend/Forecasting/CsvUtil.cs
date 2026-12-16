using System.Globalization;
using System.Text;

namespace Backend.Forecasting;

/// <summary>Minimal CSV reader (quotes, commas, CRLF) plus tolerant header and value helpers for uploaded files.</summary>
public static class CsvUtil
{
    public static (string[] Header, List<string[]> Rows) Read(string text)
    {
        var rows = new List<string[]>(); var row = new List<string>(); var sb = new StringBuilder(); bool q = false;
        if (text.Length > 0 && text[0] == '﻿') text = text[1..];
        for (int i = 0; i < text.Length; i++)
        {
            char c = text[i];
            if (q) { if (c == '"') { if (i + 1 < text.Length && text[i + 1] == '"') { sb.Append('"'); i++; } else q = false; } else sb.Append(c); continue; }
            if (c == '"') q = true;
            else if (c == ',') { row.Add(sb.ToString()); sb.Clear(); }
            else if (c == '\n' || c == '\r')
            {
                if (c == '\r' && i + 1 < text.Length && text[i + 1] == '\n') i++;
                row.Add(sb.ToString()); sb.Clear();
                if (row.Any(x => x.Trim().Length > 0)) rows.Add(row.ToArray());
                row = new List<string>();
            }
            else sb.Append(c);
        }
        row.Add(sb.ToString());
        if (row.Any(x => x.Trim().Length > 0)) rows.Add(row.ToArray());
        if (rows.Count < 2) throw new InvalidDataException("The file needs a header row and at least one data row.");
        var header = rows[0].Select(h => Norm(h)).ToArray();
        return (header, rows.Skip(1).ToList());
    }

    static string Norm(string h) => new string(h.Trim().ToLowerInvariant().Where(char.IsLetterOrDigit).ToArray());

    /// <summary>Index of the first header matching any alias (aliases are compared without spaces/underscores/case).</summary>
    public static int Col(string[] header, params string[] aliases)
    {
        foreach (var a in aliases) { int i = Array.IndexOf(header, Norm(a)); if (i >= 0) return i; }
        return -1;
    }

    public static string Cell(string[] row, int col) => col >= 0 && col < row.Length ? row[col].Trim() : "";

    public static double? Num(string s) => double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var v) ? v : null;

    public static bool Truthy(string s) { s = s.Trim().ToLowerInvariant(); return s is "1" or "true" or "yes" or "y"; }

    public static string Quote(string s) => s.Contains(',') || s.Contains('"') ? "\"" + s.Replace("\"", "\"\"") + "\"" : s;
}
