using System.Net.Http.Json;
using System.Text.Json;

namespace HospitalBilling;

public enum ChatRole { System, User, Assistant }

public sealed record ChatTurn(ChatRole Role, string Text);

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

    private static readonly HttpClient Gemini = new() { BaseAddress = new Uri("https://generativelanguage.googleapis.com/v1beta/") };

    private readonly string _apiKey;
    private readonly string _model;
    private readonly List<ChatTurn> _conversation = [new(ChatRole.System, Instructions)];
    private readonly PatientInfo _patient;
    private readonly IReadOnlyList<MedicineRequest> _requests;

    public BillingAgent(string apiKey, string model, PatientInfo patient, IReadOnlyList<MedicineRequest> requests)
    {
        _apiKey = apiKey;
        _model = model;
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
        var userTurn = new ChatTurn(ChatRole.User, text);
        var answer = await CompleteAsync([.. _conversation, userTurn]);

        var invoice = new Invoice(_patient, _requests, ParsePrices(answer));

        _conversation.Add(userTurn);
        _conversation.Add(new ChatTurn(ChatRole.Assistant, answer));
        return invoice;
    }

    private async Task<string> CompleteAsync(List<ChatTurn> turns)
    {
        var payload = new
        {
            systemInstruction = new
            {
                parts = turns.Where(t => t.Role == ChatRole.System).Select(t => new { text = t.Text })
            },
            contents = turns.Where(t => t.Role != ChatRole.System).Select(t => new
            {
                role = t.Role == ChatRole.User ? "user" : "model",
                parts = new[] { new { text = t.Text } }
            }),
            generationConfig = new { responseMimeType = "application/json" }
        };

        using var request = new HttpRequestMessage(HttpMethod.Post, $"models/{_model}:generateContent")
        {
            Content = JsonContent.Create(payload)
        };
        request.Headers.Add("x-goog-api-key", _apiKey);

        using var response = await Gemini.SendAsync(request);
        var body = await response.Content.ReadAsStringAsync();

        if (!response.IsSuccessStatusCode)
            throw new HttpRequestException($"Gemini returned HTTP {(int)response.StatusCode}: {ErrorText(body)}", null, response.StatusCode);

        try
        {
            using var doc = JsonDocument.Parse(body);
            var parts = doc.RootElement.GetProperty("candidates")[0].GetProperty("content").GetProperty("parts");
            return string.Concat(parts.EnumerateArray().Select(p => p.TryGetProperty("text", out var t) ? t.GetString() : ""));
        }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or IndexOutOfRangeException or InvalidOperationException)
        {
            throw new FormatException("Gemini returned no usable answer.", ex);
        }
    }

    private static string ErrorText(string body)
    {
        try
        {
            using var doc = JsonDocument.Parse(body);
            return doc.RootElement.GetProperty("error").GetProperty("message").GetString() ?? body;
        }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException)
        {
            return body.Length > 300 ? body[..300] : body;
        }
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
