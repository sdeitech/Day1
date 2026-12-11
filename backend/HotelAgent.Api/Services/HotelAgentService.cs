using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using HotelAgent.Api.Data;
using HotelAgent.Api.Models;
using HotelAgent.Api.Options;
using Microsoft.Extensions.Options;

namespace HotelAgent.Api.Services;

public sealed class HotelAgentService
{
    private readonly HotelDatabaseService _db;
    private readonly SmartFallbackAgent _fallback;
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly IOptionsMonitor<AiOptions> _aiOptions;
    private readonly ILogger<HotelAgentService> _logger;

    private readonly Dictionary<string, List<ConversationMessage>> _histories = new();
    private readonly Lock _historyLock = new();

    private const string SystemInstruction = """
        You are a friendly, intelligent Hotel Management & Room Booking AI Agent with full access to the hotel's PostgreSQL database.
        
        Follow this conversational booking workflow:
        1. When the user wants to book a room, ask clarifying questions step-by-step if details are missing:
           - First, ask which city or location they want (call `search_hotels` first so you know real cities/hotels in the database).
           - Next, ask which room category/type they prefer (e.g., Standard, Deluxe, Master Bedroom, Suite) based on what that hotel offers.
        2. Always check real-time database availability using `check_room_availability` (or `run_read_query`).
        3. If the user's preferred room category has 0 available rooms:
           - Clearly inform them that the requested room category is unavailable right now.
           - Suggest an available alternative at the same hotel (for example: "The Deluxe room at Grand Plaza Delhi is unavailable for now. Should I book a Master Bedroom for now?").
        4. Before calling `book_room`, make sure you know the guest's name (ask "Under whose name should I book the room?" if not provided).
        5. Once confirmed and guest name is known, call `book_room` to atomically update PostgreSQL and confirm the booking with the booking code, hotel, category, guest name, and nightly rate.
        6. You also have `get_database_schema` and `run_read_query` so you can answer any question about hotels, rooms, availability, prices, or bookings from the database.
        Keep replies concise, clear, and conversational.
        """;

    public HotelAgentService(
        HotelDatabaseService db,
        SmartFallbackAgent fallback,
        IHttpClientFactory httpClientFactory,
        IOptionsMonitor<AiOptions> aiOptions,
        ILogger<HotelAgentService> logger)
    {
        _db = db;
        _fallback = fallback;
        _httpClientFactory = httpClientFactory;
        _aiOptions = aiOptions;
        _logger = logger;
    }

    public string GetActiveModeSummary()
    {
        var opts = _aiOptions.CurrentValue;
        var provider = ResolveProvider(opts);
        return provider switch
        {
            "Gemini" => $"Gemini ({opts.GeminiModel})",
            "OpenAiCompatible" => $"LLM ({opts.OpenAiCompatibleModel})",
            _ => "Built-in Local Agent (No API Key Needed)"
        };
    }

    public async Task<ChatResponse> ProcessMessageAsync(string sessionId, string userMessage, CancellationToken ct)
    {
        var opts = _aiOptions.CurrentValue;
        var provider = ResolveProvider(opts);

        List<ConversationMessage> historySnapshot;
        lock (_historyLock)
        {
            if (!_histories.TryGetValue(sessionId, out var list))
            {
                list = [];
                _histories[sessionId] = list;
            }
            list.Add(new ConversationMessage("user", userMessage));
            if (list.Count > 30)
                list.RemoveRange(0, list.Count - 30);
            historySnapshot = [.. list];
        }

        if (provider == "Gemini" && !string.IsNullOrWhiteSpace(opts.GeminiApiKey))
        {
            try
            {
                var (reply, booking, tools) = await RunGeminiLoopAsync(historySnapshot, opts, ct);
                SaveAssistantReply(sessionId, reply);
                return new ChatResponse(sessionId, reply, $"Gemini ({opts.GeminiModel})", booking, tools);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Gemini API call failed; falling back to built-in local agent.");
            }
        }
        else if (provider == "OpenAiCompatible" && !string.IsNullOrWhiteSpace(opts.OpenAiCompatibleApiKey))
        {
            try
            {
                var (reply, booking, tools) = await RunOpenAiCompatibleLoopAsync(historySnapshot, opts, ct);
                SaveAssistantReply(sessionId, reply);
                return new ChatResponse(sessionId, reply, $"LLM ({opts.OpenAiCompatibleModel})", booking, tools);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "OpenAI-compatible API call failed; falling back to built-in local agent.");
            }
        }

        var (fallbackReply, fallbackBooking, fallbackTools) = await _fallback.HandleTurnAsync(sessionId, userMessage, _db, ct);
        SaveAssistantReply(sessionId, fallbackReply);
        return new ChatResponse(sessionId, fallbackReply, "Built-in Local Agent (PostgreSQL)", fallbackBooking, fallbackTools);
    }

    private void SaveAssistantReply(string sessionId, string reply)
    {
        lock (_historyLock)
        {
            if (_histories.TryGetValue(sessionId, out var list))
            {
                list.Add(new ConversationMessage("assistant", reply));
            }
        }
    }

    private static string ResolveProvider(AiOptions opts)
    {
        if (opts.Provider.Equals("Demo", StringComparison.OrdinalIgnoreCase))
            return "Demo";
        if (opts.Provider.Equals("Gemini", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(opts.GeminiApiKey))
            return "Gemini";
        if (opts.Provider.Equals("OpenAiCompatible", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(opts.OpenAiCompatibleApiKey))
            return "OpenAiCompatible";

        if (!string.IsNullOrWhiteSpace(opts.GeminiApiKey))
            return "Gemini";
        if (!string.IsNullOrWhiteSpace(opts.OpenAiCompatibleApiKey))
            return "OpenAiCompatible";

        return "Demo";
    }

    private async Task<(string Reply, BookingSummary? Booking, List<string> ToolsUsed)> RunGeminiLoopAsync(
        List<ConversationMessage> history,
        AiOptions opts,
        CancellationToken ct)
    {
        var client = _httpClientFactory.CreateClient();
        var url = $"https://generativelanguage.googleapis.com/v1beta/models/{opts.GeminiModel}:generateContent?key={Uri.EscapeDataString(opts.GeminiApiKey!)}";

        var contents = new JsonArray();
        foreach (var msg in history)
        {
            contents.Add(new JsonObject
            {
                ["role"] = msg.Role == "assistant" ? "model" : "user",
                ["parts"] = new JsonArray { new JsonObject { ["text"] = msg.Content } }
            });
        }

        var toolsUsed = new List<string>();
        BookingSummary? createdBooking = null;

        for (var step = 0; step < 8; step++)
        {
            var payload = new JsonObject
            {
                ["systemInstruction"] = new JsonObject
                {
                    ["parts"] = new JsonArray { new JsonObject { ["text"] = SystemInstruction } }
                },
                ["contents"] = contents,
                ["tools"] = new JsonArray
                {
                    new JsonObject { ["functionDeclarations"] = BuildGeminiToolDeclarations() }
                }
            };

            using var req = new HttpRequestMessage(HttpMethod.Post, url)
            {
                Content = new StringContent(payload.ToJsonString(), Encoding.UTF8, "application/json")
            };

            using var resp = await client.SendAsync(req, ct);
            var body = await resp.Content.ReadAsStringAsync(ct);
            if (!resp.IsSuccessStatusCode)
            {
                throw new InvalidOperationException($"Gemini error {(int)resp.StatusCode}: {body}");
            }

            var root = JsonNode.Parse(body)?.AsObject()
                ?? throw new InvalidOperationException("Empty Gemini response.");
            var candidateContent = root["candidates"]?[0]?["content"]?.AsObject()
                ?? throw new InvalidOperationException("Missing candidate content in Gemini response.");

            contents.Add(candidateContent.DeepClone());

            var parts = candidateContent["parts"]?.AsArray();
            if (parts is null || parts.Count == 0)
                return ("I couldn't generate a response. Please try again.", createdBooking, toolsUsed);

            var functionCalls = parts
                .Select(p => p?["functionCall"]?.AsObject())
                .Where(fc => fc is not null)
                .ToList();

            if (functionCalls.Count == 0)
            {
                var textReply = string.Join("\n", parts
                    .Select(p => p?["text"]?.GetValue<string>())
                    .Where(t => !string.IsNullOrWhiteSpace(t)));
                return (string.IsNullOrWhiteSpace(textReply) ? "Done." : textReply, createdBooking, toolsUsed);
            }

            var responseParts = new JsonArray();
            foreach (var fc in functionCalls)
            {
                var fnName = fc!["name"]?.GetValue<string>() ?? "";
                var fnArgs = fc["args"]?.AsObject() ?? new JsonObject();
                toolsUsed.Add(fnName);

                var (toolJson, booking) = await ExecuteToolAsync(fnName, fnArgs, ct);
                if (booking is not null) createdBooking = booking;

                responseParts.Add(new JsonObject
                {
                    ["functionResponse"] = new JsonObject
                    {
                        ["name"] = fnName,
                        ["response"] = JsonNode.Parse(toolJson)
                    }
                });
            }

            contents.Add(new JsonObject
            {
                ["role"] = "user",
                ["parts"] = responseParts
            });
        }

        return ("I checked the database, could you please rephrase or confirm what you'd like to book?", createdBooking, toolsUsed);
    }

    private async Task<(string Reply, BookingSummary? Booking, List<string> ToolsUsed)> RunOpenAiCompatibleLoopAsync(
        List<ConversationMessage> history,
        AiOptions opts,
        CancellationToken ct)
    {
        var client = _httpClientFactory.CreateClient();
        var messages = new JsonArray
        {
            new JsonObject { ["role"] = "system", ["content"] = SystemInstruction }
        };

        foreach (var msg in history)
        {
            messages.Add(new JsonObject { ["role"] = msg.Role, ["content"] = msg.Content });
        }

        var toolsUsed = new List<string>();
        BookingSummary? createdBooking = null;

        for (var step = 0; step < 8; step++)
        {
            var payload = new JsonObject
            {
                ["model"] = opts.OpenAiCompatibleModel,
                ["messages"] = messages,
                ["tools"] = BuildOpenAiTools(),
                ["tool_choice"] = "auto"
            };

            using var req = new HttpRequestMessage(HttpMethod.Post, opts.OpenAiCompatibleEndpoint)
            {
                Content = new StringContent(payload.ToJsonString(), Encoding.UTF8, "application/json")
            };
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", opts.OpenAiCompatibleApiKey);

            using var resp = await client.SendAsync(req, ct);
            var body = await resp.Content.ReadAsStringAsync(ct);
            if (!resp.IsSuccessStatusCode)
            {
                throw new InvalidOperationException($"OpenAI-compatible error {(int)resp.StatusCode}: {body}");
            }

            var root = JsonNode.Parse(body)?.AsObject()
                ?? throw new InvalidOperationException("Empty LLM response.");
            var assistantMessage = root["choices"]?[0]?["message"]?.AsObject()
                ?? throw new InvalidOperationException("Missing message in LLM response.");

            messages.Add(assistantMessage.DeepClone());

            var toolCalls = assistantMessage["tool_calls"]?.AsArray();
            if (toolCalls is null || toolCalls.Count == 0)
            {
                var content = assistantMessage["content"]?.GetValue<string>() ?? "Done.";
                return (content, createdBooking, toolsUsed);
            }

            foreach (var tcNode in toolCalls)
            {
                var tc = tcNode?.AsObject();
                if (tc is null) continue;

                var callId = tc["id"]?.GetValue<string>() ?? Guid.NewGuid().ToString("N");
                var fnName = tc["function"]?["name"]?.GetValue<string>() ?? "";
                var argsRaw = tc["function"]?["arguments"]?.GetValue<string>() ?? "{}";
                var argsObj = JsonNode.Parse(argsRaw)?.AsObject() ?? new JsonObject();

                toolsUsed.Add(fnName);
                var (toolJson, booking) = await ExecuteToolAsync(fnName, argsObj, ct);
                if (booking is not null) createdBooking = booking;

                messages.Add(new JsonObject
                {
                    ["role"] = "tool",
                    ["tool_call_id"] = callId,
                    ["content"] = toolJson
                });
            }
        }

        return ("I checked the database, could you please clarify your booking details?", createdBooking, toolsUsed);
    }

    private async Task<(string JsonResult, BookingSummary? Booking)> ExecuteToolAsync(
        string toolName,
        JsonObject args,
        CancellationToken ct)
    {
        try
        {
            switch (toolName)
            {
                case "get_database_schema":
                    return (await _db.GetDatabaseSchemaAsync(ct), null);

                case "run_read_query":
                {
                    var sql = args["sql"]?.GetValue<string>() ?? "";
                    return (await _db.ExecuteReadQueryAsync(sql, ct), null);
                }

                case "search_hotels":
                {
                    var location = args["location_or_query"]?.GetValue<string>();
                    var hotels = await _db.SearchHotelsAsync(location, ct);
                    return (JsonSerializer.Serialize(new { hotels }), null);
                }

                case "check_room_availability":
                {
                    var hotelOrLocation = args["hotel_or_location"]?.GetValue<string>() ?? "";
                    var category = args["category_name"]?.GetValue<string>();
                    return (await _db.CheckRoomAvailabilityJsonAsync(hotelOrLocation, category, ct), null);
                }

                case "book_room":
                {
                    var hotelId = args["hotel_id"]?.GetValue<int>() ?? 0;
                    var categoryName = args["category_name"]?.GetValue<string>() ?? "";
                    var guestName = args["guest_name"]?.GetValue<string>() ?? "";
                    var roomsCount = args["rooms_count"]?.GetValue<int>() ?? 1;
                    var checkIn = args["check_in_date"]?.GetValue<string>();
                    var checkOut = args["check_out_date"]?.GetValue<string>();

                    var (ok, msg, summary) = await _db.BookRoomAsync(
                        hotelId, categoryName, guestName, roomsCount, checkIn, checkOut, ct);
                    return (JsonSerializer.Serialize(new { success = ok, message = msg, booking = summary }), summary);
                }

                case "get_bookings":
                {
                    var guestName = args["guest_name"]?.GetValue<string>();
                    return (await _db.GetBookingsJsonAsync(guestName, ct), null);
                }

                case "cancel_booking":
                {
                    var bookingCode = args["booking_code"]?.GetValue<string>() ?? "";
                    var (ok, msg) = await _db.CancelBookingAsync(bookingCode, ct);
                    return (JsonSerializer.Serialize(new { success = ok, message = msg }), null);
                }

                default:
                    return (JsonSerializer.Serialize(new { error = $"Unknown tool '{toolName}'." }), null);
            }
        }
        catch (Exception ex)
        {
            return (JsonSerializer.Serialize(new { error = ex.Message }), null);
        }
    }

    private static JsonArray BuildGeminiToolDeclarations() =>
    [
        MakeGeminiFn("get_database_schema", "Inspect all tables and columns in the PostgreSQL hotel database.", new JsonObject()),
        MakeGeminiFn("run_read_query", "Run a read-only SELECT or WITH SQL query against the PostgreSQL database.",
            new JsonObject
            {
                ["sql"] = new JsonObject { ["type"] = "STRING", ["description"] = "A read-only SELECT SQL query." }
            }, ["sql"]),
        MakeGeminiFn("search_hotels", "Search hotels and their room categories by city, location, or hotel name. Omit location_or_query to list all hotels.",
            new JsonObject
            {
                ["location_or_query"] = new JsonObject { ["type"] = "STRING", ["description"] = "Optional city, location, or hotel name filter." }
            }),
        MakeGeminiFn("check_room_availability", "Check availability of a room category at a hotel or location, and return available alternatives if unavailable.",
            new JsonObject
            {
                ["hotel_or_location"] = new JsonObject { ["type"] = "STRING", ["description"] = "Hotel name, city, or location." },
                ["category_name"] = new JsonObject { ["type"] = "STRING", ["description"] = "Preferred room category (e.g., Standard, Deluxe, Master Bedroom, Suite)." }
            }, ["hotel_or_location"]),
        MakeGeminiFn("book_room", "Book a room atomically in PostgreSQL under the guest's name and decrement available_rooms.",
            new JsonObject
            {
                ["hotel_id"] = new JsonObject { ["type"] = "INTEGER", ["description"] = "The numeric hotel id from search_hotels or check_room_availability." },
                ["category_name"] = new JsonObject { ["type"] = "STRING", ["description"] = "Room category name (e.g., Standard, Deluxe, Master Bedroom, Suite)." },
                ["guest_name"] = new JsonObject { ["type"] = "STRING", ["description"] = "Full name of the guest." },
                ["rooms_count"] = new JsonObject { ["type"] = "INTEGER", ["description"] = "Number of rooms to book (default 1)." },
                ["check_in_date"] = new JsonObject { ["type"] = "STRING", ["description"] = "Optional YYYY-MM-DD check-in date." },
                ["check_out_date"] = new JsonObject { ["type"] = "STRING", ["description"] = "Optional YYYY-MM-DD check-out date." }
            }, ["hotel_id", "category_name", "guest_name"]),
        MakeGeminiFn("get_bookings", "List bookings from PostgreSQL, optionally filtered by guest name or booking code.",
            new JsonObject
            {
                ["guest_name"] = new JsonObject { ["type"] = "STRING", ["description"] = "Optional guest name or booking code filter." }
            }),
        MakeGeminiFn("cancel_booking", "Cancel an existing booking by booking code (e.g. BK-123456) and restore room inventory.",
            new JsonObject
            {
                ["booking_code"] = new JsonObject { ["type"] = "STRING", ["description"] = "The booking code to cancel." }
            }, ["booking_code"])
    ];

    private static JsonObject MakeGeminiFn(string name, string description, JsonObject properties, string[]? required = null)
    {
        var parameters = new JsonObject
        {
            ["type"] = "OBJECT",
            ["properties"] = properties
        };
        if (required is { Length: > 0 })
        {
            var reqArr = new JsonArray();
            foreach (var r in required) reqArr.Add(r);
            parameters["required"] = reqArr;
        }
        return new JsonObject
        {
            ["name"] = name,
            ["description"] = description,
            ["parameters"] = parameters
        };
    }

    private static JsonArray BuildOpenAiTools()
    {
        var arr = new JsonArray();
        foreach (var node in BuildGeminiToolDeclarations())
        {
            var fn = node!.AsObject();
            var parameters = fn["parameters"]!.AsObject().DeepClone().AsObject();
            LowercaseSchemaTypes(parameters);

            arr.Add(new JsonObject
            {
                ["type"] = "function",
                ["function"] = new JsonObject
                {
                    ["name"] = fn["name"]!.GetValue<string>(),
                    ["description"] = fn["description"]!.GetValue<string>(),
                    ["parameters"] = parameters
                }
            });
        }
        return arr;
    }

    private static void LowercaseSchemaTypes(JsonObject obj)
    {
        if (obj["type"] is JsonValue val && val.TryGetValue<string>(out var s))
            obj["type"] = s.ToLowerInvariant();

        if (obj["properties"] is JsonObject props)
        {
            foreach (var kvp in props)
            {
                if (kvp.Value is JsonObject child)
                    LowercaseSchemaTypes(child);
            }
        }
    }
}
