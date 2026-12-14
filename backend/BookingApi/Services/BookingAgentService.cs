using System.Collections.Concurrent;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace BookingApi.Services;

public record ChatRequest(string SessionId, string Context, string Message);
public record ChatResponse(string Reply, bool UsedFallback, List<string> ToolCalls);

public class BookingAgentService
{
    private readonly BookingStore _store;
    private readonly HttpClient _http;
    private readonly IConfiguration? _config;
    private readonly ConcurrentDictionary<string, List<JsonObject>> _sessions = new();

    public BookingAgentService(BookingStore store, HttpClient http, IConfiguration? config = null)
    {
        _store = store;
        _http = http;
        _config = config;
    }

    public async Task<ChatResponse> ChatAsync(ChatRequest req)
    {
        var apiKey = _config?["Gemini:ApiKey"];
        if (string.IsNullOrWhiteSpace(apiKey))
            apiKey = Environment.GetEnvironmentVariable("GEMINI_API_KEY");

        if (string.IsNullOrWhiteSpace(apiKey))
        {
            return RunLocalDemoFallback(req);
        }

        var model = _config?["Gemini:Model"];
        if (string.IsNullOrWhiteSpace(model))
            model = Environment.GetEnvironmentVariable("GEMINI_MODEL") ?? "gemini-2.5-flash";
        var sessionKey = $"{req.SessionId}:{req.Context}";
        var history = _sessions.GetOrAdd(sessionKey, _ => new List<JsonObject>());
        var toolCalls = new List<string>();

        lock (history)
        {
            history.Add(new JsonObject
            {
                ["role"] = "user",
                ["parts"] = new JsonArray { new JsonObject { ["text"] = req.Message } }
            });
        }

        var url = $"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={apiKey}";

        for (var turn = 0; turn < 5; turn++)
        {
            JsonArray contentsSnapshot;
            lock (history)
            {
                contentsSnapshot = new JsonArray(history.Select(h => JsonNode.Parse(h.ToJsonString())!).ToArray());
            }

            var payload = new JsonObject
            {
                ["system_instruction"] = new JsonObject
                {
                    ["parts"] = new JsonArray { new JsonObject { ["text"] = GetSystemPrompt(req.Context) } }
                },
                ["contents"] = contentsSnapshot,
                ["tools"] = new JsonArray { new JsonObject { ["function_declarations"] = GetToolDeclarations(req.Context) } }
            };

            var httpResp = await _http.PostAsJsonAsync(url, payload);
            var bodyText = await httpResp.Content.ReadAsStringAsync();
            if (!httpResp.IsSuccessStatusCode)
            {
                return new ChatResponse($"Gemini API error ({httpResp.StatusCode}): {bodyText}", false, toolCalls);
            }

            var root = JsonNode.Parse(bodyText)?.AsObject();
            var content = root?["candidates"]?[0]?["content"]?.AsObject();
            var parts = content?["parts"]?.AsArray();
            if (content is null || parts is null)
                return new ChatResponse("No response from Gemini.", false, toolCalls);

            lock (history)
            {
                history.Add(JsonNode.Parse(content.ToJsonString())!.AsObject());
            }

            var functionCalls = parts
                .Select(p => p?["functionCall"]?.AsObject())
                .Where(fc => fc is not null)
                .ToList();

            if (functionCalls.Count == 0)
            {
                var replyText = string.Join("\n", parts
                    .Select(p => p?["text"]?.GetValue<string>())
                    .Where(t => !string.IsNullOrWhiteSpace(t)));
                return new ChatResponse(replyText, false, toolCalls);
            }

            var responseParts = new JsonArray();
            foreach (var fc in functionCalls)
            {
                var name = fc!["name"]!.GetValue<string>();
                var args = fc["args"]?.AsObject() ?? new JsonObject();
                toolCalls.Add(name);

                var result = ExecuteTool(name, args);
                responseParts.Add(new JsonObject
                {
                    ["functionResponse"] = new JsonObject
                    {
                        ["name"] = name,
                        ["response"] = JsonNode.Parse(JsonSerializer.Serialize(result))
                    }
                });
            }

            lock (history)
            {
                history.Add(new JsonObject
                {
                    ["role"] = "user",
                    ["parts"] = responseParts
                });
            }
        }

        return new ChatResponse("Reached maximum tool-call steps.", false, toolCalls);
    }

    public object ExecuteTool(string name, JsonObject args)
    {
        string Str(string key, string fallback = "") => args[key]?.GetValue<string>() ?? fallback;
        int Int(string key, int fallback = 0) => args[key]?.GetValue<int>() ?? fallback;

        return name switch
        {
            "check_clinic_slots" => _store.CheckClinicSlots(Str("date")),
            "book_clinic_appointment" => _store.BookClinicAppointment(
                Str("patient_name"), Str("date"), Str("time"), Str("reason")),
            "list_clinic_appointments" => new { success = true, appointments = _store.ListClinicAppointments(Str("patient_name")) },
            "cancel_clinic_appointment" => _store.CancelClinicAppointment(Int("appointment_id")),
            "list_flowers" => new { success = true, inventory = _store.ListFlowers() },
            "place_flower_order" => _store.PlaceFlowerOrder(
                Str("customer_name"), Str("item_name"), Int("quantity"), Str("delivery_date")),
            "list_flower_orders" => new { success = true, orders = _store.ListFlowerOrders(Str("customer_name")) },
            "cancel_flower_order" => _store.CancelFlowerOrder(Int("order_id")),
            _ => new { success = false, error = $"Unknown tool: {name}" }
        };
    }

    private ChatResponse RunLocalDemoFallback(ChatRequest req)
    {
        var msg = req.Message.ToLowerInvariant();
        if (req.Context == "flower" || msg.Contains("flower") || msg.Contains("rose") || msg.Contains("sunflower") || msg.Contains("lily"))
        {
            var flowers = _store.ListFlowers();
            var list = string.Join(", ", flowers.Select(f => $"{f.Name} (${f.Price}, stock: {f.Stock})"));
            return new ChatResponse(
                $"[Demo Mode — set GEMINI_API_KEY for full AI chat]\nAvailable flowers: {list}.\nYou can also use the quick actions or dashboard on the right!",
                true,
                new List<string> { "list_flowers" }
            );
        }

        var slots = _store.CheckClinicSlots("2026-12-12");
        return new ChatResponse(
            $"[Demo Mode — set GEMINI_API_KEY for full AI chat]\nClinic slots for 2026-12-12: {JsonSerializer.Serialize(slots)}.\nSet GEMINI_API_KEY and restart the API to enable natural-language booking!",
            true,
            new List<string> { "check_clinic_slots" }
        );
    }

    private static string GetSystemPrompt(string context) => context switch
    {
        "clinic" => "You are a polite clinic receptionist agent. Help the user check available appointment slots, book an appointment, view existing appointments, or cancel one. Always ask for missing details (patient name, preferred date in YYYY-MM-DD, time, and reason for visit) and confirm before calling book_clinic_appointment or cancel_clinic_appointment.",
        "flower" => "You are a helpful flower shop assistant. Help the user browse available flowers, place an order, view orders, or cancel an order. Always ask for missing details (customer name, flower name, quantity, and delivery date in YYYY-MM-DD) and confirm the total price before calling place_flower_order or cancel_flower_order.",
        _ => "You are a multi-service booking assistant for both clinic appointments and flower shop orders. Determine which service the user needs and use the appropriate tools. Always gather required details and confirm before finalizing or cancelling."
    };

    private static JsonArray GetToolDeclarations(string context)
    {
        var clinic = new JsonNode[]
        {
            Decl("check_clinic_slots", "Check available clinic appointment times for a date (YYYY-MM-DD).",
                ("date", "string", "Date in YYYY-MM-DD format", true)),
            Decl("book_clinic_appointment", "Book a clinic appointment.",
                ("patient_name", "string", "Patient full name", true),
                ("date", "string", "Date in YYYY-MM-DD format", true),
                ("time", "string", "Time slot e.g. 10:00 AM", true),
                ("reason", "string", "Reason for visit", true)),
            Decl("list_clinic_appointments", "List confirmed clinic appointments.",
                ("patient_name", "string", "Optional patient name filter", false)),
            Decl("cancel_clinic_appointment", "Cancel a clinic appointment by ID.",
                ("appointment_id", "integer", "Appointment ID", true)),
        };

        var flower = new JsonNode[]
        {
            Decl("list_flowers", "List available flowers, prices, and stock."),
            Decl("place_flower_order", "Place a flower shop order.",
                ("customer_name", "string", "Customer name", true),
                ("item_name", "string", "Flower name", true),
                ("quantity", "integer", "Quantity to order", true),
                ("delivery_date", "string", "Delivery date in YYYY-MM-DD format", true)),
            Decl("list_flower_orders", "List confirmed flower orders.",
                ("customer_name", "string", "Optional customer name filter", false)),
            Decl("cancel_flower_order", "Cancel a flower order by ID.",
                ("order_id", "integer", "Order ID", true)),
        };

        var selected = context switch
        {
            "clinic" => clinic,
            "flower" => flower,
            _ => clinic.Concat(flower).ToArray()
        };

        return new JsonArray(selected.Select(n => JsonNode.Parse(n.ToJsonString())!).ToArray());
    }

    private static JsonObject Decl(
        string name,
        string description,
        params (string Name, string Type, string Desc, bool Required)[] parameters)
    {
        var props = new JsonObject();
        var req = new JsonArray();
        foreach (var p in parameters)
        {
            props[p.Name] = new JsonObject { ["type"] = p.Type, ["description"] = p.Desc };
            if (p.Required) req.Add(p.Name);
        }

        var obj = new JsonObject
        {
            ["name"] = name,
            ["description"] = description,
        };
        if (parameters.Length > 0)
        {
            obj["parameters"] = new JsonObject
            {
                ["type"] = "object",
                ["properties"] = props,
                ["required"] = req
            };
        }
        return obj;
    }
}
