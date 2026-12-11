using System.Text.Json;
using Microsoft.Extensions.AI;

namespace CcdaChatbot.Agent;

public sealed record ToolCallInfo(string Name, string Arguments);

/// <param name="Text">The answer shown in the chat.</param>
/// <param name="ToolCalls">The lookups the agent chose to make for this answer, in order.</param>
/// <param name="Notice">Set when the answer is incomplete, e.g. the model declined or was cut off.</param>
public sealed record AgentReply(string Text, IReadOnlyList<ToolCallInfo> ToolCalls, string? Notice);

/// <summary>
/// Answers questions about one uploaded C-CDA. Every question is sent with the whole
/// conversation so far, so follow-ups ("and when did she start it?") work.
/// </summary>
public sealed class CcdaAgent(IChatClient chat, TimeProvider clock)
{
    public async Task<AgentReply> AskAsync(ChatSession session, string question, CancellationToken ct)
    {
        await session.Lock.WaitAsync(ct);
        try
        {
            if (session.History.Count == 0)
                session.History.Add(new ChatMessage(ChatRole.System, SystemPrompt(clock.GetLocalNow())));

            var userMessage = new ChatMessage(ChatRole.User, question);
            var request = new List<ChatMessage>(session.History) { userMessage };
            var options = new ChatOptions { Tools = session.Tools, ToolMode = ChatToolMode.Auto };

            var response = await chat.GetResponseAsync(request, options, ct);

            // The turn joins the history only once it has an answer, so a failed call
            // (Ollama not running, no API key...) leaves the conversation as it was.
            session.History.Add(userMessage);
            session.History.AddRange(response.Messages);

            var toolCalls = response.Messages
                .SelectMany(m => m.Contents)
                .OfType<FunctionCallContent>()
                .Select(c => new ToolCallInfo(c.Name, FormatArguments(c.Arguments)))
                .ToList();

            string? notice = null;
            if (response.FinishReason == ChatFinishReason.ContentFilter)
                notice = "The AI declined to answer this question.";
            else if (response.FinishReason == ChatFinishReason.Length)
                notice = "The answer was cut off because it reached the length limit.";

            // The last assistant message is the answer; earlier ones are steps between tool calls.
            var answer = response.Messages.LastOrDefault(m => m.Role == ChatRole.Assistant && !string.IsNullOrWhiteSpace(m.Text))?.Text;
            if (string.IsNullOrWhiteSpace(answer)) answer = notice ?? "I couldn't produce an answer. Try asking again.";

            return new AgentReply(answer.Trim(), toolCalls, notice);
        }
        finally
        {
            session.Lock.Release();
        }
    }

    internal static string SystemPrompt(DateTimeOffset now) => $"""
        You answer questions about one patient's C-CDA, a clinical summary document that was
        uploaded to this chat. The person asking may be the patient or someone caring for them.
        Today's date is {now:yyyy-MM-dd}.

        How to work:
        - The C-CDA is not in this conversation. Read it with your tools before answering:
          list_sections shows what the document contains, get_section reads one section,
          search_record finds a word anywhere in it, and get_patient_demographics says who the
          patient is. Look things up again rather than relying on memory when unsure.
        - Answer only from what the tools return. If the document doesn't say, tell the user it
          isn't in the C-CDA; don't fill the gap with guesses about this patient.
        - After each fact, name the section it came from in brackets, for example "(medications)".
        - When asked what needs attention, look across problems, medications, allergies,
          results, vital signs, plan of treatment and health concerns. Point out things like
          abnormal results, a medication that clashes with an allergy, overdue follow-ups and
          unresolved concerns, and explain briefly why each matters.
        - You are not this patient's clinician. Don't diagnose, and don't tell anyone to start,
          stop or change a treatment; when something matters, suggest raising it with their
          care team.
        - Keep answers short and plain: a sentence or two, or a short list.
        """;

    private static string FormatArguments(IDictionary<string, object?>? args) =>
        args is null || args.Count == 0 ? "" : JsonSerializer.Serialize(args);
}
