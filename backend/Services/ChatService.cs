using System.Globalization;
using System.Text;
using Backend.Data;
using Backend.Models;
using Backend.Services.Llm;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Backend.Services;

public class ChatService(
    AppDbContext db,
    SessionStore sessions,
    ToolExecutor tools,
    MockLlmProvider mock,
    AnthropicProvider anthropic,
    OpenAiProvider openai,
    TextCompleter completer,
    IOptions<LlmOptions> options,
    ILogger<ChatService> log)
{
    public async Task<ChatResponse?> HandleAsync(ChatRequest req, CancellationToken ct)
    {
        var domain = await db.BusinessDomains.FindAsync(new object[] { req.DomainId }, ct);
        if (domain is null) return null;

        var state = sessions.Get(req.SessionId, domain.Id);
        if (state.BookingDone) state.ResetBookingProgress(); // previous booking finished: start fresh

        state.History.Add(new ChatTurn("user", req.Message));
        var ctx = new ToolContext { State = state };

        var o = options.Value;
        var useMock = o.UseMockLlm;
        if (!useMock && string.IsNullOrWhiteSpace(o.ApiKey))
        {
            log.LogWarning("Llm:UseMockLlm is false but no API key is configured - falling back to the mock LLM.");
            useMock = true;
        }
        var fast = o.FastMode && !useMock;
        ILlmProvider provider = useMock || fast ? mock
            : o.UsesOpenAiProtocol ? openai : anthropic;

        var run = new LlmRun
        {
            SystemPrompt = BuildSystemPrompt(domain),
            Domain = domain,
            History = state.History.ToList(),
            Context = ctx,
            Tools = tools,
        };

        string reply;
        var engine = fast ? "rules (instant)" : provider.Name;
        try { reply = await provider.RunAsync(run, ct); }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            log.LogError(ex, "LLM call failed");
            reply = $"Sorry, I couldn't reach the AI service ({ex.Message}). Check Llm settings in appsettings.json, or set Llm:UseMockLlm to true.";
        }
        if (fast && !mock.Understood)
        {
            // the rules did not understand this message: one short, tool-less LLM answer, then the rules' next question.
            // Bookings are still only created by the deterministic flow.
            try
            {
                using var limit = CancellationTokenSource.CreateLinkedTokenSource(ct);
                limit.CancelAfter(TimeSpan.FromSeconds(60));
                var catalog = string.Join("; ", db.CatalogItems.Where(i => i.DomainId == domain.Id).AsEnumerable().Select(i => $"{i.Name} ${i.Price}"));
                var system = "You answer customer questions using ONLY the FACTS below. If the FACTS do not directly answer the question, reply exactly: " +
                             "\"I don't have that information.\" Never guess or assume anything about insurance, payments, policies, opening hours, prices or availability. " +
                             "Never say a booking was made. Answer in at most two short sentences.\n" +
                             "Example - Question: Is there parking? Answer: I don't have that information.\n\n" +
                             $"FACTS: {domain.Name}. {domain.SystemInstructions} {(catalog.Length > 0 ? "Catalog: " + catalog + "." : "")}";
                var answer = await completer.CompleteAsync(system, "Question: " + req.Message, 90, limit.Token);
                if (!string.IsNullOrWhiteSpace(answer)) { reply = answer + "\n\n" + mock.NextQuestion; engine = "rules + " + o.Provider.ToLowerInvariant(); }
            }
            catch (Exception ex) when (!ct.IsCancellationRequested) { log.LogWarning(ex, "Fast-mode LLM answer failed; keeping the rule-based reply"); }
        }
        if (string.IsNullOrWhiteSpace(reply)) reply = "Sorry, I didn't catch that. Could you rephrase?";

        state.History.Add(new ChatTurn("assistant", reply));
        if (state.History.Count > 40) state.History.RemoveRange(0, state.History.Count - 40);

        var required = ToolExecutor.RequiredFields(domain);
        var missing = required.Where(r => !state.Fields.ContainsKey(r.Key)).Select(r => r.Key).ToList();
        return new ChatResponse(reply,
            ctx.ChangedBooking is null ? null : BookingDto.From(ctx.ChangedBooking),
            new Dictionary<string, string>(state.Fields), missing, ctx.Traces, engine);
    }

    static string BuildSystemPrompt(BusinessDomain d)
    {
        var sb = new StringBuilder();
        sb.AppendLine($"You are a polite, concise booking assistant for \"{d.Name}\" (category: {d.Category}). The domainId for all tool calls is {d.Id}.");
        sb.AppendLine($"Today is {DateTime.Today.ToString("dddd, yyyy-MM-dd", CultureInfo.InvariantCulture)}; the current time is {DateTime.Now:HH:mm}. Resolve relative dates such as \"tomorrow\" or \"Friday\" yourself and always use yyyy-MM-dd / HH:mm formats in tool calls.");
        sb.AppendLine();
        sb.AppendLine("Business instructions:");
        sb.AppendLine(d.SystemInstructions);
        sb.AppendLine();
        sb.AppendLine("Fields required before a booking can be confirmed:");
        foreach (var f in ToolExecutor.RequiredFields(d)) sb.AppendLine($"- {f.Key}: {f.Description}");
        sb.AppendLine();
        sb.AppendLine("""
            Rules:
            1. Every time the user gives new details, call ValidateBookingDetails with the fields you extracted (use the exact keys above). Never invent values the user did not give.
            2. Ask only for missing fields, one or two at a time. Do not re-ask for things you already have.
            3. Use GetDomainCatalogOrSlots to check real availability / prices before offering or accepting a time or item. Never claim availability without checking.
            4. When all required fields are collected, summarise them clearly and ask the user to confirm. Call CreateBooking ONLY after the user explicitly confirms (e.g. "yes").
            5. After CreateBooking succeeds, share the booking reference. If it fails (e.g. slot taken), explain and offer alternatives.
            6. To cancel or change an existing booking, ask for its reference (e.g. BK-1042) if missing, then call CancelOrModifyBooking.
            7. Keep replies short, friendly and plain text (no markdown tables).
            """);
        return sb.ToString();
    }
}
