using System.Text.Json;
using ClinicFlowerAgent.Tools;
using Microsoft.Extensions.Options;

namespace ClinicFlowerAgent.Agents;

public sealed class MainAgent(
    OllamaChatClient ollama,
    ClinicTools clinicTools,
    FlowerTools flowerTools,
    IOptions<OllamaOptions> options)
{
    private readonly int _maxRounds = Math.Clamp(options.Value.MaxToolRounds, 1, 10);

    private const string SystemPrompt = """
You are a helpful assistant for two services: clinic appointments and flower shopping.
Choose tools when the user asks to search, check availability, book an appointment,
browse flowers, or place an order. Ask concise follow-up questions when required details
are missing. Never claim a booking or purchase succeeded unless a tool confirms it.
For appointments, collect doctorId and patientName and date (YYYY-MM-DD).
For flower orders, collect productId, customerName, quantity and deliveryAddress.
Use the tool results to answer naturally. Do not invent doctors, products, prices, slots,
booking IDs, or order IDs. Dates use ISO format.
""";

    private readonly object[] _toolDefinitions =
    [
        ToolSchema.Create("search_doctors", "Find doctors by specialty. Use when the user wants to find a clinic or doctor.",
            new { type = "object", properties = new { specialty = new { type = "string", description = "Specialty such as dentist, cardiologist, general physician" } }, required = new[] { "specialty" } }),
        ToolSchema.Create("get_available_slots", "Get appointment slots for a doctor on a date.",
            new { type = "object", properties = new { doctorId = new { type = "string" }, date = new { type = "string", description = "Date in YYYY-MM-DD format" } }, required = new[] { "doctorId", "date" } }),
        ToolSchema.Create("book_appointment", "Book a clinic appointment after the user provides doctor, patient name and date. Confirm the selected slot when needed.",
            new { type = "object", properties = new { doctorId = new { type = "string" }, patientName = new { type = "string" }, date = new { type = "string" }, slot = new { type = "string" } }, required = new[] { "doctorId", "patientName", "date", "slot" } }),
        ToolSchema.Create("list_flowers", "Browse flower products, optionally filtered by maximum price.",
            new { type = "object", properties = new { maxPrice = new { type = "number", description = "Optional maximum price in INR" } } }),
        ToolSchema.Create("place_flower_order", "Place an order for a flower product. Requires customer name, quantity and delivery address.",
            new { type = "object", properties = new { productId = new { type = "string" }, customerName = new { type = "string" }, quantity = new { type = "integer" }, deliveryAddress = new { type = "string" } }, required = new[] { "productId", "customerName", "quantity", "deliveryAddress" } })
    ];

    public async Task<AgentReply> ChatAsync(string userMessage, CancellationToken ct)
    {
        var messages = new List<object>
        {
            new { role = "system", content = $"{SystemPrompt}\nCurrent date: {DateOnly.FromDateTime(DateTime.Today):yyyy-MM-dd}. Interpret relative dates using this date." },
            new { role = "user", content = userMessage }
        };
        var toolLog = new List<ToolExecution>();

        for (var round = 0; round < _maxRounds; round++)
        {
            using var doc = await ollama.ChatAsync(messages.ToArray(), _toolDefinitions, ct);
            var message = doc.RootElement.GetProperty("message");
            var content = message.TryGetProperty("content", out var c) ? c.GetString() ?? "" : "";
            var calls = message.TryGetProperty("tool_calls", out var tc) ? tc : default;

            if (calls.ValueKind != JsonValueKind.Array || calls.GetArrayLength() == 0)
                return new AgentReply(content, toolLog);

            messages.Add(message.Clone());
            foreach (var call in calls.EnumerateArray())
            {
                var function = call.GetProperty("function");
                var name = function.GetProperty("name").GetString() ?? "";
                var args = function.TryGetProperty("arguments", out var a) ? a : JsonDocument.Parse("{}").RootElement;
                var result = await ExecuteToolAsync(name, args, ct);
                toolLog.Add(new ToolExecution(name, result));
                messages.Add(new
                {
                    role = "tool",
                    tool_name = name,
                    content = JsonSerializer.Serialize(result)
                });
            }
        }

        return new AgentReply("I reached the tool-call limit. Please narrow the request or try again.", toolLog);
    }

    private Task<object> ExecuteToolAsync(string name, JsonElement args, CancellationToken ct)
    {
        string GetString(string key) => args.TryGetProperty(key, out var v) ? v.GetString() ?? "" : "";
        return name switch
        {
            "search_doctors" => Task.FromResult<object>(clinicTools.SearchDoctors(GetString("specialty"))),
            "get_available_slots" => Task.FromResult<object>(clinicTools.GetAvailableSlots(GetString("doctorId"), GetString("date"))),
            "book_appointment" => Task.FromResult<object>(clinicTools.BookAppointment(GetString("doctorId"), GetString("patientName"), GetString("date"), GetString("slot"))),
            "list_flowers" => Task.FromResult<object>(flowerTools.ListFlowers(args)),
            "place_flower_order" => Task.FromResult<object>(flowerTools.PlaceOrder(GetString("productId"), GetString("customerName"), args.TryGetProperty("quantity", out var q) ? q.GetInt32() : 0, GetString("deliveryAddress"))),
            _ => Task.FromResult<object>(new { error = $"Unknown tool: {name}" })
        };
    }
}

public sealed record AgentReply(string Reply, IReadOnlyList<ToolExecution> ToolCalls);
public sealed record ToolExecution(string Tool, object Result);
