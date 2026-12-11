using System.Text.Json;
using Anthropic;
using Anthropic.Exceptions;
using Anthropic.Models.Beta.Messages;

namespace AppointmentAgent;

/// <summary>Runs the booking chat on Claude through the official Anthropic SDK.</summary>
public sealed class ClaudeAgent : IBookingAgent
{
    private const string Model = "claude-opus-5-5";

    private readonly AnthropicClient _client = new();   // uses ANTHROPIC_API_KEY or your `ant auth login` profile
    private readonly BookingConfig _config;
    private readonly BookingService _booking;
    private readonly BookingTools _tools;
    private readonly List<BetaToolUnion> _toolDefs;
    private readonly List<BetaMessageParam> _messages = [];

    public ClaudeAgent(BookingConfig config, BookingService booking, BookingTools tools)
    {
        _config = config;
        _booking = booking;
        _tools = tools;
        _toolDefs = BookingTools.Specs.Select(spec => (BetaToolUnion)new BetaTool
        {
            Name = spec.Name,
            Description = spec.Description,
            InputSchema = new InputSchema
            {
                Properties = spec.Properties.ToDictionary(
                    p => p.Key,
                    p => JsonSerializer.SerializeToElement(new { type = "string", description = p.Value })),
                Required = spec.Required.ToList(),
            },
        }).ToList();
    }

    public string DisplayName => $"Claude ({Model})";

    public async Task RunTurn(string userText)
    {
        int checkpoint = _messages.Count;
        _messages.Add(new BetaUserMessageParam { Content = userText });
        try
        {
            await RunLoop();
        }
        catch (Exception ex)
        {
            // Roll back so the conversation stays valid for the next message.
            _messages.RemoveRange(checkpoint, _messages.Count - checkpoint);
            throw ex switch
            {
                TurnAbortedException t => t,
                AnthropicUnauthorizedException => new TurnAbortedException(
                    "Claude rejected the credentials. Run `ant auth login` or set ANTHROPIC_API_KEY, then restart."),
                AnthropicRateLimitException => new TurnAbortedException(
                    "Rate limited by the Claude API. Wait a moment and send your message again."),
                AnthropicApiException api => new TurnAbortedException($"Claude API error: {api.Message}"),
                AnthropicIOException io => new TurnAbortedException($"Network problem reaching Claude: {io.Message}"),
                _ => ex,
            };
        }
    }

    private async Task RunLoop()
    {
        for (int round = 0; round < AgentCommon.MaxToolRoundsPerTurn; round++)
        {
            BetaMessage response = await _client.Beta.Messages.Create(new MessageCreateParams
            {
                Model = Model,
                MaxTokens = 16000,
                System = AgentCommon.BuildSystemPrompt(_config, _booking.Now),
                Tools = _toolDefs,
                OutputConfig = new BetaOutputConfig { Effort = Effort.Medium },
                // If the model declines for policy reasons, the API retries on a recommended fallback model.
                Betas = ["server-side-fallback-2026-07-01"],
                Fallbacks = new Default(),
                Messages = _messages,
            });

            string? stop = response.StopReason?.Raw();
            if (stop == "refusal")
                throw new TurnAbortedException("Sorry, I can't help with that request.");

            var toolUses = new List<BetaToolUseBlock>();
            var reply = new List<string>();
            foreach (var block in response.Content)
            {
                if (block.TryPickText(out var text) && !string.IsNullOrWhiteSpace(text.Text))
                    reply.Add(text.Text.Trim());
                else if (block.TryPickToolUse(out var use))
                    toolUses.Add(use);
            }
            if (reply.Count > 0) AgentCommon.WriteAgent(string.Join("\n\n", reply));

            // A tool call cut off at max_tokens may look complete but be truncated - don't run it.
            if (stop == "max_tokens" && toolUses.Count > 0)
                throw new TurnAbortedException("The reply was cut off. Please try again.");

            // Echo Claude's reply back unchanged (keeps thinking blocks valid).
            _messages.Add(new BetaAssistantMessageParam
            {
                Content = response.Content.Select(b => new BetaContentBlockParam(b.Json)).ToList(),
            });

            if (stop == "pause_turn") continue;
            if (stop != "tool_use" || toolUses.Count == 0) return;

            // Run every tool call and send all results back in ONE user message.
            var results = new List<BetaContentBlockParam>();
            foreach (var use in toolUses)
            {
                var (content, isError) = _tools.Execute(use.Name, use.Input);
                results.Add(new BetaToolResultBlockParam { ToolUseID = use.ID, Content = content, IsError = isError });
            }
            _messages.Add(new BetaUserMessageParam { Content = results });
        }

        throw new TurnAbortedException("That took too many steps. Could you rephrase or simplify the request?");
    }
}
