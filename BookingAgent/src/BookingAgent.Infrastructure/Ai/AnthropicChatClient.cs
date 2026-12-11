using System.Text.Json;
using Anthropic;
using Anthropic.Core;
using Anthropic.Exceptions;
using Anthropic.Models.Messages;
using BookingAgent.Core.Agent;
using BookingAgent.Core.Common;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace BookingAgent.Infrastructure.Ai;

public sealed class AnthropicOptions
{
    public const string Section = "Anthropic";

    /// <summary>Optional. When empty the SDK resolves credentials itself (ANTHROPIC_API_KEY, or `ant auth login`).</summary>
    public string? ApiKey { get; set; }
    public string Model { get; set; } = "claude-opus-5-5";
    public int MaxTokens { get; set; } = 16000;
}

/// <summary>Maps the provider-neutral types to and from the Anthropic SDK. Nothing else in the solution references the SDK.</summary>
public sealed class AnthropicChatClient(
    AnthropicClient client,
    IOptions<AnthropicOptions> options,
    ILogger<AnthropicChatClient> logger) : IAiChatClient
{
    private readonly AnthropicOptions _opt = options.Value;

    public async Task<AiResponse> CompleteAsync(AiRequest request, CancellationToken ct)
    {
        var parameters = new MessageCreateParams
        {
            Model = _opt.Model,
            MaxTokens = _opt.MaxTokens,
            System = request.System,
            Tools = request.Tools.Select(ToTool).ToList(),
            Messages = request.Messages.Select(ToMessage).ToList(),
            // One tool call per model turn keeps the approval flow simple and the user in control.
            ToolChoice = new ToolChoiceAuto { DisableParallelToolUse = true },
        };

        Message response;
        try
        {
            response = await client.Messages.Create(parameters, ct);
        }
        catch (AnthropicRateLimitException ex)
        {
            logger.LogWarning(ex, "Anthropic rate limit hit");
            throw new AiUnavailableException("The assistant is busy right now. Please try again in a moment.", ex);
        }
        catch (AnthropicApiException ex)
        {
            logger.LogError(ex, "Anthropic API call failed");
            throw new AiUnavailableException("The assistant is unavailable right now. Please try again shortly.", ex);
        }
        catch (HttpRequestException ex)
        {
            logger.LogError(ex, "Could not reach Anthropic");
            throw new AiUnavailableException("The assistant is unavailable right now. Please try again shortly.", ex);
        }

        return new AiResponse(response.Content.Select(FromBlock).OfType<AiBlock>().ToList(), MapStop(response.StopReason));
    }

    // ------------------------------------------------------------------ request mapping

    private static ToolUnion ToTool(AiToolDefinition def)
    {
        using var doc = JsonDocument.Parse(def.InputSchemaJson);
        var root = doc.RootElement;

        var properties = new Dictionary<string, JsonElement>();
        if (root.TryGetProperty("properties", out var props))
            foreach (var p in props.EnumerateObject())
                properties[p.Name] = p.Value.Clone();

        var required = root.TryGetProperty("required", out var req)
            ? req.EnumerateArray().Select(e => e.GetString()!).ToList()
            : [];

        return new Tool
        {
            Name = def.Name,
            Description = def.Description,
            InputSchema = new() { Properties = properties, Required = required },
        };
    }

    private static MessageParam ToMessage(AiMessage message)
    {
        var blocks = message.Blocks.Select(ToBlockParam).ToList();
        return message.Role == AiMessage.Assistant
            ? new AssistantMessageParam { Content = blocks }
            : new UserMessageParam { Content = blocks };
    }

    private static ContentBlockParam ToBlockParam(AiBlock b) => b.Kind switch
    {
        AiBlockKind.Text => new TextBlockParam { Text = b.Text ?? "" },
        // Thinking blocks must go back unchanged (signature included) for the same conversation.
        AiBlockKind.Thinking => new ThinkingBlockParam { Thinking = b.Text ?? "", Signature = b.Signature ?? "" },
        AiBlockKind.RedactedThinking => new RedactedThinkingBlockParam { Data = b.Text ?? "" },
        AiBlockKind.ToolUse => new ToolUseBlockParam
        {
            ID = b.ToolUseId ?? "",
            Name = b.ToolName ?? "",
            Input = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(b.InputJson ?? "{}") ?? [],
        },
        AiBlockKind.ToolResult => new ToolResultBlockParam
        {
            ToolUseID = b.ToolUseId ?? "",
            Content = b.Text ?? "",
            IsError = b.IsError,
        },
        _ => throw new InvalidOperationException($"Unsupported block kind {b.Kind}."),
    };

    // ------------------------------------------------------------------ response mapping

    private static AiBlock? FromBlock(ContentBlock block)
    {
        if (block.TryPickText(out TextBlock? text))
            return new AiBlock(AiBlockKind.Text, Text: text.Text);
        if (block.TryPickThinking(out ThinkingBlock? thinking))
            return new AiBlock(AiBlockKind.Thinking, Text: thinking.Thinking, Signature: thinking.Signature);
        if (block.TryPickRedactedThinking(out RedactedThinkingBlock? redacted))
            return new AiBlock(AiBlockKind.RedactedThinking, Text: redacted.Data);
        if (block.TryPickToolUse(out ToolUseBlock? use))
            return new AiBlock(AiBlockKind.ToolUse, ToolUseId: use.ID, ToolName: use.Name, InputJson: JsonSerializer.Serialize(use.Input));
        return null; // block types we never asked for are ignored
    }

    private static AiStopReason MapStop(ApiEnum<string, StopReason>? reason)
    {
        var raw = reason?.Raw();
        return raw switch
        {
            "end_turn" or "stop_sequence" => AiStopReason.EndTurn,
            "tool_use" => AiStopReason.ToolUse,
            "max_tokens" => AiStopReason.MaxTokens,
            "refusal" => AiStopReason.Refusal,
            _ => AiStopReason.Other,
        };
    }
}
