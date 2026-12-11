namespace OrderAgent.Web.Infrastructure;

public static class CredentialCheck
{
    /// <summary>
    /// True when an API key or token is set in config or the environment. An `ant auth login`
    /// profile also works with the SDK but isn't detected here, so false means "probably not set".
    /// </summary>
    public static bool IsConfigured(IConfiguration config) =>
        !string.IsNullOrWhiteSpace(config["Anthropic:ApiKey"])
        || !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("ANTHROPIC_API_KEY"))
        || !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("ANTHROPIC_AUTH_TOKEN"));
}
