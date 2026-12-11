using System.ClientModel;
using System.ClientModel.Primitives;
using System.Collections.Concurrent;
using System.Text.Json.Nodes;

namespace SimpleAgent.Agent;

/// <summary>
/// HTTP pipeline hook for OpenAI-compatible providers that attach extra, provider-specific fields
/// to tool calls and require them back on the next request.
///
/// Gemini 3/4 thinking models return each tool call as
///   { "id": ..., "type": "function", "function": {...},
///     "extra_content": { "google": { "thought_signature": "..." } } }
/// and reject the follow-up request with 400 "Function call is missing a thought_signature" unless
/// that field is sent back unchanged. The OpenAI SDK doesn't know the field and drops it, so this
/// hook remembers every unknown field per tool-call id from responses and re-inserts it into the
/// matching assistant tool call in later requests. Harmless for providers that send no extras.
/// </summary>
public sealed class ToolCallExtrasPolicy : PipelinePolicy
{
    private const int MaxRemembered = 10_000;
    private static readonly HashSet<string> StandardFields = ["id", "type", "function", "index"];

    private readonly ConcurrentDictionary<string, JsonObject> _extrasByCallId = new();

    /// <summary>Number of tool calls whose extra fields are remembered (for tests/diagnostics).</summary>
    public int RememberedCount => _extrasByCallId.Count;

    public override void Process(PipelineMessage message, IReadOnlyList<PipelinePolicy> pipeline, int currentIndex)
    {
        InjectExtras(message);
        ProcessNext(message, pipeline, currentIndex);
        CaptureExtras(message);
    }

    public override async ValueTask ProcessAsync(PipelineMessage message, IReadOnlyList<PipelinePolicy> pipeline, int currentIndex)
    {
        InjectExtras(message);
        await ProcessNextAsync(message, pipeline, currentIndex).ConfigureAwait(false);
        CaptureExtras(message);
    }

    /// <summary>Response side: remember non-standard fields of each returned tool call.</summary>
    private void CaptureExtras(PipelineMessage message)
    {
        try
        {
            if (message.Response is not { Status: 200 } response) return;
            if (JsonNode.Parse(response.Content.ToString()) is not JsonObject root) return;
            if (root["choices"] is not JsonArray choices) return;

            if (_extrasByCallId.Count > MaxRemembered) _extrasByCallId.Clear();

            foreach (var toolCall in choices.OfType<JsonObject>()
                         .Select(c => c["message"]?["tool_calls"]).OfType<JsonArray>()
                         .SelectMany(a => a.OfType<JsonObject>()))
            {
                if (toolCall["id"]?.GetValue<string>() is not { } id) continue;
                var extras = new JsonObject();
                foreach (var (key, value) in toolCall)
                    if (!StandardFields.Contains(key) && value is not null)
                        extras[key] = value.DeepClone();
                if (extras.Count > 0) _extrasByCallId[id] = extras;
            }
        }
        catch
        {
            // Never break a request because of this best-effort hook.
        }
    }

    /// <summary>Request side: put remembered fields back onto assistant tool calls in the history.</summary>
    private void InjectExtras(PipelineMessage message)
    {
        if (_extrasByCallId.IsEmpty || message.Request.Content is not { } content) return;
        try
        {
            using var buffer = new MemoryStream();
            content.WriteTo(buffer);
            if (JsonNode.Parse(buffer.ToArray()) is not JsonObject root || root["messages"] is not JsonArray messages) return;

            bool changed = false;
            foreach (var toolCall in messages.OfType<JsonObject>()
                         .Where(m => m["role"]?.GetValue<string>() == "assistant")
                         .Select(m => m["tool_calls"]).OfType<JsonArray>()
                         .SelectMany(a => a.OfType<JsonObject>()))
            {
                if (toolCall["id"]?.GetValue<string>() is not { } id || !_extrasByCallId.TryGetValue(id, out var extras)) continue;
                foreach (var (key, value) in extras)
                {
                    if (toolCall.ContainsKey(key)) continue;
                    toolCall[key] = value?.DeepClone();
                    changed = true;
                }
            }

            if (changed)
                message.Request.Content = BinaryContent.Create(BinaryData.FromString(root.ToJsonString()));
        }
        catch
        {
            // Leave the request as it was.
        }
    }
}
