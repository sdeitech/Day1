using System.Reflection;
using Microsoft.SemanticKernel;
using RagAgent.Plugins;
using RagAgent.Services;

namespace RagAgent.Agent;

/// <summary>
/// Which LLM to use.
///   Provider "azure"  : Endpoint = your Azure OpenAI resource URL, Model = your deployment name.
///   Anything else     : any OpenAI-compatible API, e.g. "groq", "gemini", "ollama".
///                       Endpoint = that provider's OpenAI-compatible base URL, Model = its model name.
/// </summary>
public sealed record LlmSettings(string Provider, string Endpoint, string ApiKey, string Model)
{
    public bool IsAzure => Provider.Equals("azure", StringComparison.OrdinalIgnoreCase);
}

/// <summary>
/// Builds an agent for one user. Each agent gets its own UserContext and its own copy of the tools,
/// so two users calling the API at the same time can never see each other's data.
/// </summary>
public sealed class AgentFactory
{
    private readonly DataStore _store;
    private readonly AuditLog _audit;
    private readonly LlmSettings _llm;

    public AgentFactory(DataStore store, AuditLog audit, LlmSettings llm)
    {
        _store = store;
        _audit = audit;
        _llm = llm;
    }

    public DelegationLoopAgent Create(UserContext user)
    {
        var builder = Kernel.CreateBuilder();

        if (_llm.IsAzure)
            builder.AddAzureOpenAIChatCompletion(_llm.Model, _llm.Endpoint, _llm.ApiKey);
        else
            builder.AddOpenAIChatCompletion(modelId: _llm.Model, endpoint: new Uri(_llm.Endpoint), apiKey: _llm.ApiKey);

        // The tools are created WITHOUT a plugin name, so the model sees plain names like
        // "list_my_patients" instead of "PatientRecords-list_my_patients". Some models (and Groq's
        // validation) fail with the prefixed names.
        var tools = ToolsFrom(new PatientRecordsPlugin(_store, user, _audit))
            .Concat(ToolsFrom(new ProjectArchivePlugin(_store, user, _audit)))
            .ToList();

        return new DelegationLoopAgent(builder.Build(), user, tools);
    }

    /// <summary>Turns every [KernelFunction] method on an object into a standalone tool.</summary>
    private static IEnumerable<KernelFunction> ToolsFrom(object target) =>
        target.GetType()
            .GetMethods(BindingFlags.Public | BindingFlags.Instance)
            .Where(m => m.GetCustomAttribute<KernelFunctionAttribute>() is not null)
            .Select(m => KernelFunctionFactory.CreateFromMethod(m, target));
}
