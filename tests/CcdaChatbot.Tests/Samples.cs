using CcdaChatbot.Ccda;

namespace CcdaChatbot.Tests;

/// <summary>The synthetic ONC certification test documents in /samples.</summary>
internal static class Samples
{
    public static string PathOf(string name) => Path.Combine(AppContext.BaseDirectory, "samples", name);

    public static CcdaDocument KatherineJones()
    {
        using var stream = File.OpenRead(PathOf("onc-sample-katherine-jones.xml"));
        return CcdaParser.Parse(stream);
    }
}
