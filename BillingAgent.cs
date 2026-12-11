using System.ClientModel;
using System.Text.Json;
using OpenAI;
using OpenAI.Chat;

namespace HospitalBilling;

public sealed class BillingAgent
{
    private const string Instructions = """
        You price medicines for a hospital pharmacy in India.

        Every reply must be a single JSON object and nothing else:
        {"medicines":[{"name":"Dolo 650","mrp":30.0,"override":false,"known":true}]}

        - Return one entry per requested medicine, in the same order.
        - "name": fix small spelling mistakes (e.g. "cetrizine" -> "Cetirizine"). If you cannot identify
          the medicine, return the name unchanged and set "known" to false.
        - "mrp": typical Indian MRP in rupees for ONE unit of the stated form
          (Tablet = 1 tablet, Strip = 1 strip, Syrup = 1 bottle).
        - Never compute totals or GST.

        Later messages may change prices, e.g. "make Dolo 650 Rs 35". Return the complete list again,
        with "override": true on every price the user has set so far. Leave other prices as they were.
        """;

    private static readonly Uri Endpoint = new("https://openrouter.ai/api/v1");

    private readonly ChatClient _chat;
    private readonly List<ChatMessage> _conversation = [new SystemChatMessage(Instructions)];
    private readonly PatientInfo _patient;
    private readonly IReadOnlyList<MedicineRequest> _requests;

    public BillingAgent(string apiKey, string model, PatientInfo patient, IReadOnlyList<MedicineRequest> requests)
    {
        _chat = new ChatClient(model, new ApiKeyCredential(apiKey), new OpenAIClientOptions { Endpoint = Endpoint });
        _patient = patient;
        _requests = requests;
    }

    public Task<Invoice> CreateInvoiceAsync()
    {
        var list = string.Join('\n', _requests.Select((m, i) => $"{i + 1}. {m.Name} - {m.Quantity} x {m.Form}"));
        return AskAsync($"Price these medicines:\n{list}");
    }

    public Task<Invoice> ReviseAsync(string instruction) => AskAsync(instruction);

    private async Task<Invoice> AskAsync(string text)
    {
        var userTurn = new UserChatMessage(text);
        ChatCompletion completion = await _chat.CompleteChatAsync(_conversation.Append(userTurn).ToList());
        var answer = completion.Content[0].Text;

        var invoice = new Invoice(_patient, _requests, ParsePrices(answer));

        _conversation.Add(userTurn);
        _conversation.Add(new AssistantChatMessage(answer));
        return invoice;
    }

    private List<PricedMedicine> ParsePrices(string answer)
    {
        try
        {
            var json = answer[Math.Max(0, answer.IndexOf('{'))..(answer.LastIndexOf('}') + 1)];
            using var doc = JsonDocument.Parse(json);
            var prices = doc.RootElement.GetProperty("medicines").EnumerateArray()
                .Select(m => new PricedMedicine(
                    Name: m.TryGetProperty("name", out var n) && n.GetString() is { Length: > 0 } name ? name.Trim() : "",
                    UnitMrp: decimal.Round(m.GetProperty("mrp").GetDecimal(), 2, MidpointRounding.AwayFromZero),
                    IsOverride: m.TryGetProperty("override", out var o) && o.ValueKind == JsonValueKind.True,
                    IsKnown: !m.TryGetProperty("known", out var k) || k.ValueKind != JsonValueKind.False))
                .ToList();

            if (prices.Count != _requests.Count || prices.Any(p => p.UnitMrp < 0))
                throw new FormatException($"expected {_requests.Count} valid prices, got {prices.Count}");

            return prices.Select((p, i) => p.Name.Length > 0 ? p : p with { Name = _requests[i].Name }).ToList();
        }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException or FormatException or ArgumentOutOfRangeException)
        {
            throw new FormatException($"The model's reply could not be used ({ex.Message}).", ex);
        }
    }
}
