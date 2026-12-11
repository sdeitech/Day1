namespace HospitalBilling;

public static class ConsoleInput
{
    public static string Line(string prompt)
    {
        Console.Write(prompt);
        var line = Console.ReadLine();
        if (line is null) Environment.Exit(0);
        return line.Trim();
    }

    public static string RequiredText(string prompt)
    {
        while (true)
        {
            var value = Line(prompt);
            if (value.Length > 0) return value;
            Console.WriteLine("  Please enter a value.");
        }
    }

    public static int Number(string prompt, int min, int max)
    {
        while (true)
        {
            if (int.TryParse(Line(prompt), out var n) && n >= min && n <= max) return n;
            Console.WriteLine($"  Please enter a number from {min} to {max}.");
        }
    }

    public static T Pick<T>(string prompt) where T : struct, Enum
    {
        var choices = Enum.GetValues<T>();
        var menu = string.Join(" / ", choices.Select((c, i) => $"{i + 1}.{c}"));

        while (true)
        {
            var answer = Line($"{prompt} ({menu}): ");

            if (int.TryParse(answer, out var n) && n >= 1 && n <= choices.Length)
                return choices[n - 1];

            var hits = choices
                .Where(c => answer.Length > 0
                         && (c.ToString().StartsWith(answer, StringComparison.OrdinalIgnoreCase)
                             || answer.StartsWith(c.ToString(), StringComparison.OrdinalIgnoreCase)))
                .ToArray();

            if (hits.Length == 1) return hits[0];
            Console.WriteLine($"  Please choose one of: {string.Join(", ", choices)}.");
        }
    }
}
