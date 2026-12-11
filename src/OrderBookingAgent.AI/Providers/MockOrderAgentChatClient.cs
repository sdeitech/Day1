using System.Globalization;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Extensions.AI;
using OrderBookingAgent.AI.Prompts;
using OrderBookingAgent.AI.Tools;
using OrderBookingAgent.Application.Services;

namespace OrderBookingAgent.AI.Providers;

/// <summary>
/// MOCK LLM — a deterministic, rule-based stand-in for a real model, used for automated tests and for running
/// the POC without API credentials. It speaks the real <see cref="IChatClient"/> protocol: it emits genuine
/// <see cref="FunctionCallContent"/> requests that are executed by Microsoft Agent Framework's function-invocation
/// pipeline against the real business services, and reads the real tool results back.
/// Every reply it writes is prefixed with "[Mock AI]" so it can never be mistaken for a live LLM response.
/// </summary>
public sealed partial class MockOrderAgentChatClient : IChatClient
{
    public const string Prefix = "[Mock AI] ";
    public const string ModelId = "mock-order-agent-v1";

    private static readonly Dictionary<string, int> NumberWords = new(StringComparer.OrdinalIgnoreCase)
    {
        ["a"] = 1, ["an"] = 1, ["one"] = 1, ["two"] = 2, ["three"] = 3, ["four"] = 4, ["five"] = 5,
        ["six"] = 6, ["seven"] = 7, ["eight"] = 8, ["nine"] = 9, ["ten"] = 10
    };

    public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var list = messages.ToList();
        var lastUser = list.FindLastIndex(m => m.Role == ChatRole.User);
        var userText = lastUser >= 0 ? list[lastUser].Text ?? string.Empty : string.Empty;
        var context = ParseContext(list);

        var turn = list.Skip(lastUser + 1).ToList();
        var calls = turn.SelectMany(m => m.Contents.OfType<FunctionCallContent>()).ToDictionary(c => c.CallId);
        var executed = turn.SelectMany(m => m.Contents.OfType<FunctionResultContent>())
            .Where(r => calls.ContainsKey(r.CallId))
            .Select(r => new Executed(calls[r.CallId], ToJson(r.Result)))
            .ToList();

        ChatMessage reply;
        if (executed.Count > 12)
        {
            reply = Text("I've done several lookups but couldn't finish this request. Could you rephrase it?");
        }
        else
        {
            reply = executed.Count == 0 ? Plan(userText, context) : Continue(userText, context, executed);
        }

        return Task.FromResult(new ChatResponse(reply) { ModelId = ModelId, FinishReason = reply.Contents.OfType<FunctionCallContent>().Any() ? ChatFinishReason.ToolCalls : ChatFinishReason.Stop });
    }

    public async IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null,
        [EnumeratorCancellation] CancellationToken cancellationToken = default)
    {
        var response = await GetResponseAsync(messages, options, cancellationToken);
        foreach (var update in response.ToChatResponseUpdates()) yield return update;
    }

    public object? GetService(Type serviceType, object? serviceKey = null) =>
        serviceKey is null && serviceType.IsInstanceOfType(this) ? this : null;

    public void Dispose() { }

    // ---------------------------------------------------------------- first step: intent -> tool calls

    private static ChatMessage Plan(string text, MockContext ctx)
    {
        var orderNumber = OrderNumberRegex().Match(text);
        var lower = text.ToLowerInvariant();

        if (lower.Contains("cancel"))
        {
            return Calls(Call(nameof(OrderAgentTools.CancelOrder), "cancel", new()
            {
                ["orderNumber"] = orderNumber.Success ? orderNumber.Value.ToUpperInvariant() : null,
                ["reason"] = "Customer requested cancellation"
            }));
        }

        if (orderNumber.Success)
        {
            return Calls(Call(nameof(OrderAgentTools.GetOrderStatus), "status", new() { ["orderNumber"] = orderNumber.Value.ToUpperInvariant() }));
        }

        if (ConfirmationDetector.IsExplicitConfirmation(text))
        {
            if (ctx.State == "AwaitingConfirmation") return Calls(Call(nameof(OrderAgentTools.ConfirmOrder), "confirm", new()));
            if (ctx.HasDraft) return Calls(Call(nameof(OrderAgentTools.GetOrderSummary), "summary", new()));
            return Text("There is no order waiting for confirmation yet. Tell me what you'd like to buy, e.g. \"2 Dell laptops\".");
        }

        var details = ParseDetails(text);
        if (details.Email is not null && details.Phone is not null && Regex.IsMatch(lower, @"\b(existing|returning|already|my account|registered)\b"))
        {
            return Calls(Call(nameof(OrderAgentTools.GetCustomerDetails), "customer", new() { ["email"] = details.Email, ["phone"] = details.Phone }));
        }

        var items = ParseItems(text);
        if (items.Count > 0)
        {
            return Calls(items.Select((item, i) => Call(nameof(OrderAgentTools.SearchProducts), $"item|{i}|{item.Quantity}|{item.Mode}",
                new() { ["query"] = item.Query, ["maxResults"] = 3 })).ToArray());
        }

        if (details.HasAny)
        {
            if (!ctx.HasDraft) return Text("Thanks! I've noted that, but let's pick your products first. What would you like to order?");
            return Calls(Call(nameof(OrderAgentTools.UpdateDraftOrder), "details", DetailArgs(details)));
        }

        if (Regex.IsMatch(lower, @"\b(summary|review|total|my order|my cart|checkout|check out)\b") && ctx.HasDraft)
        {
            return Calls(Call(nameof(OrderAgentTools.GetOrderSummary), "summary", new()));
        }

        if (Regex.IsMatch(lower, @"\b(show|list|what|which|have|looking|browse|catalog|search|find|need|want|any|recommend)\b") || lower.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length <= 3)
        {
            if (Regex.IsMatch(lower, @"^\s*(hi|hello|hey|namaste|good (morning|afternoon|evening))\b[\s!.]*$"))
            {
                return Text(Greeting);
            }

            return Calls(Call(nameof(OrderAgentTools.SearchProducts), "browse", new() { ["query"] = text.Length > 100 ? text[..100] : text, ["maxResults"] = 5 }));
        }

        return Text(Greeting);
    }

    private const string Greeting = "Hello! I can help you find products and place an order. Try something like \"I want 2 Dell laptops and 1 wireless mouse\".";

    // ---------------------------------------------------------------- following steps: tool results -> next action

    private static ChatMessage Continue(string text, MockContext ctx, List<Executed> executed)
    {
        var last = executed[^1];
        var lastTool = last.Call.Name;
        var itemSearches = executed.Where(e => e.Call.Name == nameof(OrderAgentTools.SearchProducts) && e.Call.CallId.StartsWith("item|", StringComparison.Ordinal)).ToList();
        var inventoryChecks = executed.Where(e => e.Call.Name == nameof(OrderAgentTools.CheckInventory)).ToList();
        var draftOps = executed.Where(e => e.Call.Name is nameof(OrderAgentTools.CreateDraftOrder) or nameof(OrderAgentTools.UpdateDraftOrder)).ToList();

        // Step 2: item searches done -> check inventory for the best match of each item.
        if (lastTool == nameof(OrderAgentTools.SearchProducts) && itemSearches.Count > 0 && inventoryChecks.Count == 0)
        {
            var checks = new List<FunctionCallContent>();
            var notFound = new List<string>();
            foreach (var search in itemSearches)
            {
                var parts = search.Call.CallId.Split('|');
                var product = FirstProduct(search.Json);
                if (product is null)
                {
                    notFound.Add(search.Call.Arguments?["query"]?.ToString() ?? "item");
                    continue;
                }

                var qty = int.Parse(parts[2], CultureInfo.InvariantCulture);
                var mode = parts[3];
                var existingQty = ctx.DraftQuantities.GetValueOrDefault(product.Value.GetProperty("productId").GetInt32());
                var effectiveQty = mode switch { "add" => existingQty + qty, "remove" => 0, _ => qty };
                checks.Add(Call(nameof(OrderAgentTools.CheckInventory), $"inv|{parts[1]}|{effectiveQty}|{mode}",
                    new() { ["productId"] = product.Value.GetProperty("productId").GetInt32(), ["quantity"] = mode == "remove" ? 1 : effectiveQty }));
            }

            if (checks.Count == 0)
            {
                return Text($"Sorry, I couldn't find anything in our catalog matching {string.Join(", ", notFound.Select(n => $"\"{n}\""))}. Could you describe it differently?");
            }

            return Calls(checks.ToArray());
        }

        // Step 3: inventory checked -> create or update the draft.
        if (lastTool == nameof(OrderAgentTools.CheckInventory) && draftOps.Count == 0)
        {
            var problems = new List<string>();
            var items = new List<object>();
            var removals = new List<int>();
            foreach (var check in inventoryChecks)
            {
                var parts = check.Call.CallId.Split('|');
                var productId = Convert.ToInt32(check.Call.Arguments!["productId"], CultureInfo.InvariantCulture);
                if (parts[3] == "remove")
                {
                    removals.Add(productId);
                    continue;
                }

                if (!Success(check.Json))
                {
                    problems.Add(Message(check.Json));
                    continue;
                }

                var inventory = check.Json.GetProperty("data").GetProperty("inventory");
                if (!inventory.GetProperty("isAvailable").GetBoolean())
                {
                    problems.Add(inventory.GetProperty("message").GetString()!);
                    continue;
                }

                items.Add(new { productId, quantity = int.Parse(parts[2], CultureInfo.InvariantCulture) });
            }

            if (items.Count == 0 && removals.Count == 0)
            {
                return Text("I couldn't add those items: " + string.Join(" ", problems) + " Would you like a different quantity or product?");
            }

            var details = ParseDetails(text);
            var args = DetailArgs(details);
            if (ctx.HasDraft)
            {
                if (items.Count > 0) args["setItems"] = items;
                if (removals.Count > 0) args["removeProductIds"] = removals;
                return Calls(Call(nameof(OrderAgentTools.UpdateDraftOrder), "draft|" + Encode(problems), args));
            }

            args["items"] = items;
            return Calls(Call(nameof(OrderAgentTools.CreateDraftOrder), "draft|" + Encode(problems), args));
        }

        // Returning customer verified -> copy their saved details into the draft.
        if (lastTool == nameof(OrderAgentTools.GetCustomerDetails) && Success(last.Json) && ctx.HasDraft && draftOps.Count == 0)
        {
            var c = last.Json.GetProperty("data").GetProperty("customer");
            var args = new Dictionary<string, object?>
            {
                ["customerName"] = c.GetProperty("fullName").GetString(),
                ["email"] = c.GetProperty("email").GetString(),
                ["phone"] = c.GetProperty("phone").GetString()
            };
            if (c.TryGetProperty("defaultAddress", out var addr) && addr.ValueKind == JsonValueKind.Object) args["deliveryAddress"] = addr.Clone();
            return Calls(Call(nameof(OrderAgentTools.UpdateDraftOrder), "draft|", args));
        }

        // Step 4: draft created/updated -> summary when complete, otherwise ask for what's missing.
        if (lastTool is nameof(OrderAgentTools.CreateDraftOrder) or nameof(OrderAgentTools.UpdateDraftOrder))
        {
            var problems = Decode(last.Call.CallId);
            if (!Success(last.Json)) return Text(Failure(last.Json, "I couldn't update your order"));

            var draft = last.Json.GetProperty("data").GetProperty("draft");
            if (draft.GetProperty("isComplete").GetBoolean())
            {
                return Calls(Call(nameof(OrderAgentTools.GetOrderSummary), "summary|" + Encode(problems), new()));
            }

            var sb = new StringBuilder();
            if (problems.Count > 0) sb.AppendLine("Note: " + string.Join(" ", problems)).AppendLine();
            sb.AppendLine(last.Call.Name == nameof(OrderAgentTools.CreateDraftOrder) ? "I've started a draft order for you:" : "I've updated your draft order:");
            AppendLines(sb, draft.GetProperty("summary"));
            sb.AppendLine().Append("To continue I still need your ").Append(DescribeMissing(draft.GetProperty("missingFields"))).Append('.');
            return Text(sb.ToString());
        }

        if (lastTool == nameof(OrderAgentTools.GetOrderSummary))
        {
            if (!Success(last.Json)) return Text(Failure(last.Json, "I couldn't prepare the summary"));
            var draft = last.Json.GetProperty("data").GetProperty("draft");
            var problems = Decode(last.Call.CallId);
            var sb = new StringBuilder();
            if (problems.Count > 0) sb.AppendLine("Note: " + string.Join(" ", problems)).AppendLine();
            sb.AppendLine("Here is your order summary:");
            AppendSummary(sb, draft.GetProperty("summary"));
            sb.AppendLine();
            sb.Append(draft.GetProperty("awaitingConfirmation").GetBoolean()
                ? "Shall I place this order? Reply \"yes, confirm\" or press Confirm Order. You can also ask me to change anything."
                : "To continue I still need your " + DescribeMissing(draft.GetProperty("missingFields")) + ".");
            return Text(sb.ToString());
        }

        if (lastTool == nameof(OrderAgentTools.ConfirmOrder))
        {
            if (!Success(last.Json)) return Text(Failure(last.Json, "Your order has NOT been placed"));
            var order = last.Json.GetProperty("data").GetProperty("order");
            return Text($"{Message(last.Json)} Your order number is {order.GetProperty("orderNumber").GetString()} and the total charged is {Money(order.GetProperty("grandTotal"), order.GetProperty("currency").GetString())}. Thank you for shopping with us!");
        }

        if (lastTool == nameof(OrderAgentTools.SearchProducts))
        {
            if (!Success(last.Json)) return Text(Failure(last.Json, "Search failed"));
            var products = last.Json.GetProperty("data").GetProperty("products");
            if (products.GetArrayLength() == 0) return Text("I couldn't find matching products in our catalog. Try a category such as laptops, monitors, headphones, keyboards, t-shirts or office supplies.");
            var sb = new StringBuilder("Here's what I found:\n");
            foreach (var p in products.EnumerateArray())
            {
                var stock = p.GetProperty("isOrderable").GetBoolean()
                    ? p.GetProperty("availableQuantity").GetInt32() > 0 ? $"{p.GetProperty("availableQuantity").GetInt32()} in stock" : "out of stock"
                    : "not available";
                sb.AppendLine($"- {p.GetProperty("name").GetString()} (ID {p.GetProperty("productId").GetInt32()}, {p.GetProperty("sku").GetString()}) - {Money(p.GetProperty("unitPrice"), p.GetProperty("currency").GetString())}, {stock}");
            }

            sb.Append("Tell me which product and how many you'd like.");
            return Text(sb.ToString());
        }

        // Status / cancel / customer lookups and anything else: relay the backend's message.
        return Text(Success(last.Json) ? Message(last.Json) : Failure(last.Json, "That didn't work"));
    }

    // ---------------------------------------------------------------- parsing helpers

    private sealed record ParsedItem(int Quantity, string Query, string Mode);

    private sealed record ParsedDetails(string? Name, string? Email, string? Phone, Dictionary<string, object?>? Address)
    {
        public bool HasAny => Name is not null || Email is not null || Phone is not null || Address is not null;
    }

    [GeneratedRegex(@"\bORD-\d{8}-[A-Z0-9]{6}\b", RegexOptions.IgnoreCase)]
    private static partial Regex OrderNumberRegex();

    [GeneratedRegex(@"\b(my name is|name is|name:)|\b(e-?mail|phone|mobile|contact|address|deliver|ship)\b", RegexOptions.IgnoreCase)]
    private static partial Regex DetailStartRegex();

    [GeneratedRegex(@"(?:^|\s)(?<qty>\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:x\s+)?(?:units?\s+of\s+|pcs\s+of\s+|pieces?\s+of\s+|packs?\s+of\s+)?(?<name>[a-z][a-z0-9\-' ]{1,60})", RegexOptions.IgnoreCase)]
    private static partial Regex ItemRegex();

    [GeneratedRegex(@"\b(?:remove|delete|drop)\s+(?:the\s+|my\s+)?(?<name>[a-z][a-z0-9\-' ]{1,60})", RegexOptions.IgnoreCase)]
    private static partial Regex RemoveRegex();

    [GeneratedRegex(@"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")]
    private static partial Regex EmailRegex();

    [GeneratedRegex(@"(?:\+91[\s\-]?)?\b[6-9]\d{4}[\s\-]?\d{5}\b")]
    private static partial Regex PhoneRegex();

    [GeneratedRegex(@"\b(?:my name is|name is|name:|this is)\s+(?<name>[A-Za-z][A-Za-z .'\-]{1,60}?)(?=\s*(?:,|;|\.|$|\band\b|\bemail\b|\bphone\b|\bmobile\b|\bmy\b))", RegexOptions.IgnoreCase)]
    private static partial Regex NameRegex();

    [GeneratedRegex(@"\b(?:address(?:\s+is)?|deliver(?:\s+it)?\s+to|ship(?:\s+it)?\s+to)\s*[:\-]?\s*(?<addr>.+)$", RegexOptions.IgnoreCase | RegexOptions.Singleline)]
    private static partial Regex AddressRegex();

    [GeneratedRegex(@"\b[1-9]\d{5}\b")]
    private static partial Regex PinRegex();

    private static readonly string[] Fillers = ["please", "for me", "too", "also", "as well", "thanks", "thank you", "now", "today", "instead"];

    private static List<ParsedItem> ParseItems(string text)
    {
        var lower = text.ToLowerInvariant();
        var cut = DetailStartRegex().Match(text);
        var itemText = cut.Success ? text[..cut.Index] : text;

        var items = new List<ParsedItem>();
        foreach (Match m in RemoveRegex().Matches(itemText))
        {
            items.Add(new ParsedItem(0, CleanName(m.Groups["name"].Value), "remove"));
        }

        var hasIntent = Regex.IsMatch(lower, @"\b(buy|order|want|need|add|get|purchase|book|change|update|make|set|instead|like|take)\b");
        var mode = Regex.IsMatch(lower, @"\b(change|update|make it|set|instead|only)\b") ? "set" : "add";
        var remaining = RemoveRegex().Replace(itemText, " ");

        foreach (var segment in Regex.Split(remaining, @",|;|\band\b|&|\+|\bplus\b|\balso\b", RegexOptions.IgnoreCase))
        {
            var m = ItemRegex().Match(segment);
            if (!m.Success) continue;
            var qtyText = m.Groups["qty"].Value;
            if (!hasIntent && !char.IsDigit(qtyText[0])) continue;
            var qty = NumberWords.TryGetValue(qtyText, out var n) ? n : int.Parse(qtyText, CultureInfo.InvariantCulture);
            var name = CleanName(m.Groups["name"].Value);
            if (name.Length < 2) continue;
            items.Add(new ParsedItem(qty, name, mode));
        }

        return hasIntent || items.Any(i => i.Mode == "remove") ? items : items.Where(_ => Regex.IsMatch(text.TrimStart(), @"^\d")).ToList();
    }

    private static string CleanName(string name)
    {
        var cleaned = name.Trim().TrimEnd('.', '!', '?');
        foreach (var filler in Fillers)
        {
            if (cleaned.EndsWith(" " + filler, StringComparison.OrdinalIgnoreCase)) cleaned = cleaned[..^(filler.Length + 1)];
        }

        cleaned = Regex.Replace(cleaned, @"^(of|the|more)\s+", "", RegexOptions.IgnoreCase);
        return cleaned.Trim();
    }

    private static ParsedDetails ParseDetails(string text)
    {
        var email = EmailRegex().Match(text);
        var phone = PhoneRegex().Match(text);
        var name = NameRegex().Match(text);

        Dictionary<string, object?>? address = null;
        var addr = AddressRegex().Match(text);
        if (addr.Success)
        {
            var raw = addr.Groups["addr"].Value;
            raw = EmailRegex().Replace(raw, "");
            raw = PhoneRegex().Replace(raw, "");
            var pin = PinRegex().Match(raw);
            var parts = raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(p => pin.Success ? p.Replace(pin.Value, "").Trim() : p)
                .Select(p => p.Trim(' ', '.', '-'))
                .Where(p => p.Length > 0 && !p.Equals("india", StringComparison.OrdinalIgnoreCase) && !Regex.IsMatch(p, @"^(and\s+)?(my\s+)?(e-?mail|phone|mobile)\b", RegexOptions.IgnoreCase))
                .ToList();
            if (parts.Count >= 3)
            {
                address = new Dictionary<string, object?>
                {
                    ["line1"] = string.Join(", ", parts.Take(parts.Count - 2)),
                    ["line2"] = null,
                    ["city"] = parts[^2],
                    ["state"] = parts[^1],
                    ["postalCode"] = pin.Success ? pin.Value : "",
                    ["country"] = "India"
                };
            }
        }

        return new ParsedDetails(
            name.Success ? name.Groups["name"].Value.Trim() : null,
            email.Success ? email.Value : null,
            phone.Success ? phone.Value : null,
            address);
    }

    private static Dictionary<string, object?> DetailArgs(ParsedDetails d)
    {
        var args = new Dictionary<string, object?>();
        if (d.Name is not null) args["customerName"] = d.Name;
        if (d.Email is not null) args["email"] = d.Email;
        if (d.Phone is not null) args["phone"] = d.Phone;
        if (d.Address is not null) args["deliveryAddress"] = d.Address;
        return args;
    }

    private sealed record MockContext(string State, bool HasDraft, Dictionary<int, int> DraftQuantities);

    private static MockContext ParseContext(List<ChatMessage> messages)
    {
        var ctxText = messages.LastOrDefault(m => m.Role == ChatRole.System && (m.Text ?? "").StartsWith(AgentInstructions.ContextMarker, StringComparison.Ordinal))?.Text ?? string.Empty;
        string state = "New";
        var hasDraft = false;
        var quantities = new Dictionary<int, int>();
        foreach (var line in ctxText.Split('\n', StringSplitOptions.TrimEntries))
        {
            if (line.StartsWith("workflow_state=", StringComparison.Ordinal)) state = line["workflow_state=".Length..];
            if (line.StartsWith("draft_status=", StringComparison.Ordinal)) hasDraft = line != "draft_status=none";
            if (line.StartsWith("draft_line=", StringComparison.Ordinal))
            {
                var m = Regex.Match(line, @"productId:(\d+)\|qty:(\d+)");
                if (m.Success) quantities[int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture)] = int.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture);
            }
        }

        return new MockContext(state, hasDraft, quantities);
    }

    // ---------------------------------------------------------------- output helpers

    private sealed record Executed(FunctionCallContent Call, JsonElement Json);

    private static FunctionCallContent Call(string name, string tag, Dictionary<string, object?> args) =>
        new($"{tag}|{Guid.NewGuid():N}"[..Math.Min(tag.Length + 33, 240)], name, args);

    private static ChatMessage Calls(params FunctionCallContent[] calls) => new(ChatRole.Assistant, [.. calls]);

    private static ChatMessage Text(string text) => new(ChatRole.Assistant, Prefix + text);

    private static string Encode(List<string> problems) => Convert.ToBase64String(Encoding.UTF8.GetBytes(string.Join("\u001f", problems)));

    private static List<string> Decode(string callId)
    {
        var parts = callId.Split('|');
        if (parts.Length < 3 || parts[1].Length == 0) return [];
        try
        {
            return Encoding.UTF8.GetString(Convert.FromBase64String(parts[1])).Split('\u001f', StringSplitOptions.RemoveEmptyEntries).ToList();
        }
        catch (FormatException)
        {
            return [];
        }
    }

    private static JsonElement ToJson(object? result) => result switch
    {
        JsonElement e => e,
        string s when s.TrimStart().StartsWith('{') => JsonDocument.Parse(s).RootElement.Clone(),
        null => JsonDocument.Parse("{}").RootElement.Clone(),
        _ => JsonSerializer.SerializeToElement(result, AgentJson.Options)
    };

    private static JsonElement? FirstProduct(JsonElement json)
    {
        if (!Success(json)) return null;
        var products = json.GetProperty("data").GetProperty("products");
        foreach (var p in products.EnumerateArray())
        {
            if (p.GetProperty("isOrderable").GetBoolean()) return p;
        }

        return products.GetArrayLength() > 0 ? products[0] : null;
    }

    private static bool Success(JsonElement json) => json.TryGetProperty("success", out var s) && s.ValueKind == JsonValueKind.True;

    private static string Message(JsonElement json) => json.TryGetProperty("message", out var m) ? m.GetString() ?? string.Empty : string.Empty;

    private static string Failure(JsonElement json, string prefix)
    {
        var code = json.TryGetProperty("errorCode", out var c) ? c.GetString() : null;
        return $"{prefix}: {Message(json)}{(code is null ? "" : $" ({code})")}";
    }

    private static string DescribeMissing(JsonElement missing)
    {
        var labels = missing.EnumerateArray().Select(m => m.GetString() switch
        {
            "customerName" => "full name",
            "email" => "email address",
            "phone" => "10-digit mobile number",
            "deliveryAddress" => "delivery address (street, city, state, 6-digit PIN)",
            var other => other
        }).ToList();
        return labels.Count <= 1 ? string.Join("", labels) : string.Join(", ", labels.Take(labels.Count - 1)) + " and " + labels[^1];
    }

    private static void AppendLines(StringBuilder sb, JsonElement summary)
    {
        var currency = summary.GetProperty("currency").GetString();
        foreach (var line in summary.GetProperty("lines").EnumerateArray())
        {
            sb.AppendLine($"- {line.GetProperty("quantity").GetInt32()} x {line.GetProperty("productName").GetString()} @ {Money(line.GetProperty("unitPrice"), currency)} = {Money(line.GetProperty("lineTotal"), currency)}");
        }

        sb.AppendLine($"Grand total: {Money(summary.GetProperty("grandTotal"), currency)}");
    }

    private static void AppendSummary(StringBuilder sb, JsonElement s)
    {
        var currency = s.GetProperty("currency").GetString();
        foreach (var line in s.GetProperty("lines").EnumerateArray())
        {
            sb.AppendLine($"- {line.GetProperty("quantity").GetInt32()} x {line.GetProperty("productName").GetString()} @ {Money(line.GetProperty("unitPrice"), currency)} = {Money(line.GetProperty("lineTotal"), currency)}");
        }

        sb.AppendLine($"Subtotal: {Money(s.GetProperty("subtotal"), currency)}");
        if (s.GetProperty("discountTotal").GetDecimal() > 0) sb.AppendLine($"Discounts: -{Money(s.GetProperty("discountTotal"), currency)}");
        sb.AppendLine($"GST: {Money(s.GetProperty("taxAmount"), currency)}");
        sb.AppendLine($"Delivery: {Money(s.GetProperty("deliveryCharge"), currency)}");
        sb.AppendLine($"Grand total: {Money(s.GetProperty("grandTotal"), currency)}");
        if (s.TryGetProperty("customerName", out var n)) sb.AppendLine($"Customer: {n.GetString()} ({s.GetProperty("customerEmail").GetString()}, {s.GetProperty("customerPhone").GetString()})");
        if (s.TryGetProperty("deliveryAddress", out var a) && a.ValueKind == JsonValueKind.Object)
        {
            sb.AppendLine($"Deliver to: {a.GetProperty("line1").GetString()}, {a.GetProperty("city").GetString()}, {a.GetProperty("state").GetString()} {a.GetProperty("postalCode").GetString()}");
        }
    }

    private static string Money(JsonElement value, string? currency)
    {
        var amount = value.GetDecimal();
        var formatted = amount.ToString("N2", CultureInfo.GetCultureInfo("en-IN"));
        return currency == "INR" ? $"₹{formatted}" : $"{formatted} {currency}";
    }
}
