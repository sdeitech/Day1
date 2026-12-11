using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using OrderAgent.Web.Data;
using OrderAgent.Web.Models;

namespace OrderAgent.Web.Agent;

/// <summary>
/// Built-in order agent that needs no API key and no internet. It understands short English / Hindi /
/// Hinglish requests by keywords and patterns, plans which tools to call, asks for anything missing
/// (customer, items, address), and pauses for approval before placing or cancelling an order.
/// It uses the same tools, approval flow and response shape as the Claude agent, so the UI is identical.
/// </summary>
public partial class LocalOrderAgentService(OrderTools tools, IOrderStore store, TimeProvider clock) : IOrderAgentService
{
    private static readonly TimeSpan Ttl = TimeSpan.FromMinutes(60);
    private static readonly CultureInfo India = new("en-IN");
    private readonly ConcurrentDictionary<string, LocalConversation> _conversations = new();

    // ------------------------------------------------------------------ IOrderAgentService

    public Task<AgentResponse> ChatAsync(string? conversationId, string message, CancellationToken ct)
    {
        var conv = GetOrCreate(conversationId);
        lock (conv)
        {
            if (conv.Pending is not null)
                throw new ConversationConflictException("Approve or reject the pending action first.");

            var turn = new Turn(conv);
            Handle(conv, message.Trim(), turn);
            return Task.FromResult(turn.ToResponse());
        }
    }

    public Task<AgentResponse> ResolveApprovalsAsync(string conversationId, IReadOnlyList<ApprovalDecision> decisions, CancellationToken ct)
    {
        var conv = Get(conversationId);
        lock (conv)
        {
            var pending = conv.Pending ?? throw new ConversationConflictException("There are no actions waiting for approval.");
            var decision = decisions.FirstOrDefault(d => d.ActionId == pending.ActionId)
                           ?? throw new ConversationConflictException($"A decision is required for action {pending.ActionId}.");

            conv.Pending = null;
            var turn = new Turn(conv);

            if (!decision.Approved)
            {
                turn.Log(pending.Tool, pending.Input, new ToolResult("The operator declined this action. Nothing was changed.", true));
                turn.Say(pending.Tool == "create_order"
                    ? "Theek hai, order **place nahi** kiya. Kuch badalna ho to batao."
                    : "Theek hai, order **cancel nahi** kiya. Wo waise hi rahega.");
                return Task.FromResult(turn.ToResponse());
            }

            var result = tools.ExecuteWrite(pending.Tool, pending.Input);
            turn.Log(pending.Tool, pending.Input, result);

            if (result.IsError)
            {
                turn.Say($"Ye nahi ho paya: {result.Content}");
            }
            else
            {
                var order = JsonSerializer.Deserialize<OrderDto>(result.Content)!;
                turn.Say(pending.Tool == "create_order"
                    ? $"Order **{order.OrderId}** place ho gaya! Total **{Money(order.Total)}**.\n\n" +
                      string.Join("\n", order.Items.Select(i => $"- {i.Quantity} x {i.Name}")) +
                      $"\n\nDelivery: {order.ShippingAddress}"
                    : $"Order **{order.OrderId}** cancel ho gaya. Items wapas stock me daal diye gaye.");
            }
            return Task.FromResult(turn.ToResponse());
        }
    }

    public bool EndConversation(string conversationId) => _conversations.TryRemove(conversationId, out _);

    // ------------------------------------------------------------------ The "brain"

    private void Handle(LocalConversation conv, string text, Turn turn)
    {
        var msg = Parse(text);
        var awaitingCancelId = conv.AwaitingCancelId;   // only applies to the very next message
        conv.AwaitingCancelId = false;

        // 1. Stop an order that is still being collected.
        if (conv.Draft is not null && msg.Has(StopWords) && msg.OrderId is null)
        {
            conv.Draft = null;
            conv.AwaitingCancelId = false;
            turn.Say("Theek hai, ye order chhod diya. Aur kuch?");
            return;
        }

        // 2. Something about a specific order id.
        if (msg.OrderId is { } orderId && (msg.Has(CancelWords) || awaitingCancelId))
        {
            ProposeCancel(conv, orderId, text, turn);
            return;
        }
        if (msg.OrderId is { } trackId)
        {
            Track(trackId, turn);
            return;
        }

        // 3. Cancel without an id: ask for it.
        if (msg.Has(CancelWords) && conv.Draft is null)
        {
            conv.AwaitingCancelId = true;
            turn.Say("Kaunsa order cancel karna hai? Order id batao, jaise **ORD-1001**.");
            return;
        }

        // 4. List orders ("CUST-1 ke orders", "saare orders dikhao").
        if (msg.Has(OrdersWords) || (msg.Has(["order"]) && msg.Has(ShowWords) && msg.Products.Count == 0 && conv.Draft is null))
        {
            ListOrders(msg.CustomerId, turn);
            return;
        }

        // 5. Place an order, or continue filling one in.
        if (conv.Draft is not null
            || (msg.Has(BuyWords) && (msg.Products.Count > 0 || msg.Has(["order"])))
            || (msg.Products.Count > 0 && (msg.CustomerId is not null || ExtractAddress(text) is not null)))
        {
            ContinueOrder(conv, msg, text, turn);
            return;
        }

        // 6. Products / stock.
        if (msg.Products.Count > 0 || msg.Has(ProductWords))
        {
            ShowProducts(msg, turn);
            return;
        }

        // 7. Greeting / help / not understood.
        turn.Say((msg.Has(GreetWords) ? "Namaste! " : "Ye mujhe samajh nahi aaya. ") +
                 "Main ye kar sakta hoon:\n\n" +
                 "- **Stock dekhna**: \"saare products dikhao\" ya \"keyboard ka stock\"\n" +
                 "- **Order dena**: \"CUST-1 ke liye 2 keyboard order karo, address 12 MG Road, Indore\"\n" +
                 "- **Order track**: \"ORD-1000 kahan hai?\"\n" +
                 "- **Orders dekhna**: \"CUST-2 ke orders dikhao\"\n" +
                 "- **Cancel**: \"ORD-1001 cancel karo\"");
    }

    private void Track(string orderId, Turn turn)
    {
        var input = Input(new { order_id = orderId });
        var result = tools.ExecuteRead("get_order", input);
        turn.Log("get_order", input, result);

        if (result.IsError)
        {
            turn.Say($"**{orderId}** naam ka koi order nahi mila. Order id check karo.");
            return;
        }

        var o = store.GetOrder(orderId)!;
        var status = o.Status switch
        {
            OrderStatus.Placed => "place ho chuka hai, abhi pack hona baaki hai",
            OrderStatus.Packed => "pack ho gaya hai, jaldi ship hoga",
            OrderStatus.Shipped => "ship ho chuka hai, raste me hai",
            OrderStatus.Delivered => "deliver ho chuka hai",
            _ => "cancel ho chuka hai",
        };
        turn.Say($"Order **{o.OrderId}** {status}.\n\n" +
                 string.Join("\n", o.Lines.Select(l => $"- {l.Quantity} x {l.Name}")) +
                 $"\n\nCustomer: {o.CustomerId} · Address: {o.ShippingAddress} · Total **{Money(o.Total)}**");
    }

    private void ListOrders(string? customerId, Turn turn)
    {
        var input = Input(new { customer_id = customerId ?? "" });
        turn.Log("list_orders", input, tools.ExecuteRead("list_orders", input));

        var orders = store.GetOrders(customerId);
        if (orders.Count == 0)
        {
            turn.Say(customerId is null ? "Abhi koi order nahi hai." : $"**{customerId}** ke koi orders nahi mile.");
            return;
        }
        turn.Say((customerId is null ? $"Kul **{orders.Count}** orders:" : $"**{customerId}** ke **{orders.Count}** order(s):") + "\n\n" +
                 string.Join("\n", orders.Select(o =>
                     $"- **{o.OrderId}** · {o.Status} · {string.Join(", ", o.Lines.Select(l => $"{l.Quantity} x {l.Name}"))} · {Money(o.Total)}")));
    }

    private void ShowProducts(ParsedMessage msg, Turn turn)
    {
        var query = msg.Products.Count == 1 ? msg.Products[0].Product.Sku : "";
        var input = Input(new { query });
        turn.Log("search_products", input, tools.ExecuteRead("search_products", input));

        var products = msg.Products.Count > 0 ? msg.Products.Select(p => p.Product).ToList() : store.SearchProducts(null).ToList();
        turn.Say((msg.Products.Count > 0 ? "Ye raha:" : "Saare products aur stock:") + "\n\n" +
                 string.Join("\n", products.Select(p =>
                     $"- **{p.Name}** ({p.Sku}): {Money(p.Price)} · {(p.Stock == 0 ? "**out of stock**" : $"{p.Stock} in stock")}")) +
                 "\n\nOrder karna ho to bolo, jaise \"CUST-1 ke liye 2 keyboard order karo\".");
    }

    private void ContinueOrder(LocalConversation conv, ParsedMessage msg, string text, Turn turn)
    {
        var draft = conv.Draft ??= new OrderDraft();

        if (msg.CustomerId is not null) draft.CustomerId = msg.CustomerId;
        if (msg.Products.Count > 0) draft.Items = msg.Products.Select(p => (p.Product.Sku, p.Quantity)).ToList();
        if (ExtractAddress(text) is { } address) draft.Address = address;
        else if (draft.AskingFor == "address" && msg.Products.Count == 0 && msg.CustomerId is null && text.Length >= 5)
            draft.Address = text.Trim().TrimEnd('.', '!');

        // Ask for whatever is still missing, one thing at a time.
        if (draft.Items.Count == 0)
        {
            draft.AskingFor = "items";
            turn.Say("Kya order karna hai? Product aur quantity batao, jaise \"2 keyboard\" ya \"1 monitor\".");
            return;
        }
        if (draft.CustomerId is null)
        {
            draft.AskingFor = "customer";
            turn.Say($"{Describe(draft.Items)}: theek hai. Ye kis customer ke liye hai? Customer id batao, jaise **CUST-1**.");
            return;
        }
        if (draft.Address is null)
        {
            draft.AskingFor = "address";
            turn.Say($"**{draft.CustomerId}** ke liye {Describe(draft.Items)}. Delivery address kya hai?");
            return;
        }

        // Everything known: check stock and prepare the order for approval.
        var input = Input(new
        {
            customer_id = draft.CustomerId,
            shipping_address = draft.Address,
            items = draft.Items.Select(i => new { sku = i.Sku, quantity = i.Quantity }),
        });
        var lookup = Input(new { query = "" });
        turn.Log("search_products", lookup, tools.ExecuteRead("search_products", lookup));

        var preview = tools.Preview("create_order", input);
        if (preview.IsError)
        {
            turn.Log("create_order", input, preview);
            draft.Items = [];
            draft.AskingFor = "items";
            var alternatives = store.SearchProducts(null).Where(p => p.Stock > 0).Take(4)
                .Select(p => $"- {p.Name}: {p.Stock} in stock, {Money(p.Price)}");
            turn.Say($"Ye order nahi ban sakta: {preview.Content}\n\nIn me se kuch aur chahiye?\n\n{string.Join("\n", alternatives)}");
            return;
        }

        conv.Draft = null;
        conv.Pending = new PendingAction($"act_{Guid.NewGuid():N}"[..16], "create_order", input, preview.Content);
        turn.Say("Order ready hai. Neeche details check karke **Approve** karo.");
    }

    private void ProposeCancel(LocalConversation conv, string orderId, string text, Turn turn)
    {
        var reason = text.Length > 120 ? text[..120] : text;
        var input = Input(new { order_id = orderId, reason });
        var lookup = Input(new { order_id = orderId });
        turn.Log("get_order", lookup, tools.ExecuteRead("get_order", lookup));

        var preview = tools.Preview("cancel_order", input);
        if (preview.IsError)
        {
            turn.Log("cancel_order", input, preview);
            turn.Say($"Ye order cancel nahi ho sakta: {preview.Content}");
            return;
        }

        conv.Pending = new PendingAction($"act_{Guid.NewGuid():N}"[..16], "cancel_order", input, preview.Content);
        turn.Say($"**{orderId}** cancel karne ke liye aapka approval chahiye.");
    }

    // ------------------------------------------------------------------ Understanding text

    private static readonly string[] CancelWords = ["cancel", "cancal", "radd", "rad", "cancle", "hata"];
    private static readonly string[] StopWords = ["rehne", "chhodo", "chodo", "nevermind", "stop", "mat", "nahi"];
    private static readonly string[] OrdersWords = ["orders", "history"];
    private static readonly string[] ShowWords = ["dikhao", "dikha", "show", "list", "saare", "sare", "sab", "all", "batao"];
    private static readonly string[] BuyWords = ["order", "buy", "kharid", "kharidna", "chahiye", "chaiye", "mangwa", "mangwao", "place", "book", "lena", "bhejo", "bhej"];
    private static readonly string[] ProductWords = ["product", "products", "stock", "catalog", "price", "prices", "daam", "rate", "available", "items", "saman", "maal"];
    private static readonly string[] GreetWords = ["hi", "hello", "hey", "namaste", "namaskar", "help", "madad"];

    private static readonly Dictionary<string, int> NumberWords = new(StringComparer.OrdinalIgnoreCase)
    {
        ["ek"] = 1, ["one"] = 1, ["a"] = 1, ["an"] = 1,
        ["do"] = 2, ["two"] = 2, ["teen"] = 3, ["three"] = 3, ["char"] = 4, ["chaar"] = 4, ["four"] = 4,
        ["paanch"] = 5, ["panch"] = 5, ["five"] = 5, ["chhe"] = 6, ["six"] = 6, ["saat"] = 7, ["seven"] = 7,
        ["aath"] = 8, ["eight"] = 8, ["nau"] = 9, ["nine"] = 9, ["das"] = 10, ["ten"] = 10,
    };

    /// <summary>Extra words people use for products, mapped to a word in the product name.</summary>
    private static readonly Dictionary<string, string> Synonyms = new(StringComparer.OrdinalIgnoreCase)
    {
        ["camera"] = "webcam", ["cam"] = "webcam", ["headset"] = "headphones", ["headphone"] = "headphones",
        ["usb"] = "hub", ["keybord"] = "keyboard", ["kibord"] = "keyboard", ["mice"] = "mouse", ["screen"] = "monitor",
    };

    /// <summary>Name words too generic to identify a product on their own.</summary>
    private static readonly HashSet<string> WeakNameWords = ["wireless", "mechanical", "noise", "cancelling", "inch", "laptop", "usb-c", "1080p"];

    private ParsedMessage Parse(string text)
    {
        var words = Tokenize(text);
        var catalog = store.SearchProducts(null);
        var found = new List<(Product Product, int Quantity)>();

        for (int i = 0; i < words.Count; i++)
        {
            var word = Synonyms.GetValueOrDefault(words[i], words[i]);
            var product = catalog.FirstOrDefault(p => p.Sku.Equals(word, StringComparison.OrdinalIgnoreCase))
                          ?? catalog.FirstOrDefault(p => NameWords(p).Contains(word) && !WeakNameWords.Contains(word))
                          ?? catalog.FirstOrDefault(p => NameWords(p).Contains(Singular(word)) && !WeakNameWords.Contains(Singular(word)));
            if (product is null || found.Any(f => f.Product.Sku == product.Sku)) continue;
            found.Add((product, QuantityBefore(words, i)));
        }

        return new ParsedMessage(
            words.ToHashSet(),
            OrderIdRegex().Match(text) is { Success: true } o ? $"ORD-{o.Groups[1].Value}" : null,
            CustomerIdRegex().Match(text) is { Success: true } c ? $"CUST-{c.Groups[1].Value}" : null,
            found);
    }

    /// <summary>Looks up to 3 words back for a quantity ("2 mechanical keyboard", "do keyboard").</summary>
    private static int QuantityBefore(List<string> words, int index)
    {
        for (int j = index - 1; j >= Math.Max(0, index - 3); j--)
        {
            if (int.TryParse(words[j], out var n) && n is > 0 and <= 1000) return n;
            // "de do" / "kar do" means "give / do it", not the number two.
            if (words[j] == "do" && j > 0 && words[j - 1] is "de" or "kar" or "karke") continue;
            if (NumberWords.TryGetValue(words[j], out var w)) return w;
            if (words[j].StartsWith("cust-") || words[j].StartsWith("ord-")) break;
        }
        return 1;
    }

    private static string? ExtractAddress(string text)
    {
        var m = AddressRegex().Match(text);
        if (!m.Success) return null;
        var address = TrailingVerbRegex().Replace(m.Groups["a"].Value, "").Trim().Trim(',', '.', '!', ' ');
        return address.Length >= 3 ? address : null;
    }

    private static List<string> Tokenize(string text) =>
        TokenRegex().Matches(text.ToLowerInvariant()).Select(m => m.Value).ToList();

    private static HashSet<string> NameWords(Product p) => Tokenize(p.Name).ToHashSet();

    private static string Singular(string w) => w.Length > 3 && w.EndsWith('s') ? w[..^1] : w;

    [GeneratedRegex(@"\bord[-\s]?(\d+)\b", RegexOptions.IgnoreCase)]
    private static partial Regex OrderIdRegex();

    [GeneratedRegex(@"\bcust(?:omer)?[-\s]?(\d+)\b", RegexOptions.IgnoreCase)]
    private static partial Regex CustomerIdRegex();

    [GeneratedRegex(@"(?:delivery\s+address|address|addr|pata|ship\s+to|deliver\s+to)\s*(?:hai|is|:|-)?\s*(?<a>.+)$", RegexOptions.IgnoreCase)]
    private static partial Regex AddressRegex();

    [GeneratedRegex(@"\s+(?:pe|par|per|pr)?\s*(?:bhejo|bhej\s*do|bhejna|deliver\s*karo|kar\s*do|karo)\s*$", RegexOptions.IgnoreCase)]
    private static partial Regex TrailingVerbRegex();

    [GeneratedRegex(@"[a-z0-9]+(?:-[a-z0-9]+)*")]
    private static partial Regex TokenRegex();

    // ------------------------------------------------------------------ Helpers & state

    private static string Money(decimal amount) => "₹" + amount.ToString("N0", India);

    private string Describe(List<(string Sku, int Quantity)> items) =>
        string.Join(", ", items.Select(i => $"{i.Quantity} x {store.SearchProducts(i.Sku).FirstOrDefault()?.Name ?? i.Sku}"));

    private static IReadOnlyDictionary<string, JsonElement> Input(object value) =>
        JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(JsonSerializer.Serialize(value))!;

    private LocalConversation GetOrCreate(string? id)
    {
        if (!string.IsNullOrWhiteSpace(id)) return Get(id);
        foreach (var (key, c) in _conversations)
            if (clock.GetUtcNow() - c.LastActivity > Ttl) _conversations.TryRemove(key, out _);
        var conv = new LocalConversation { LastActivity = clock.GetUtcNow() };
        _conversations[conv.Id] = conv;
        return conv;
    }

    private LocalConversation Get(string id)
    {
        if (!_conversations.TryGetValue(id, out var c) || clock.GetUtcNow() - c.LastActivity > Ttl)
        {
            _conversations.TryRemove(id, out _);
            throw new ConversationNotFoundException(id);
        }
        c.LastActivity = clock.GetUtcNow();
        return c;
    }

    private sealed record ParsedMessage(
        HashSet<string> Words, string? OrderId, string? CustomerId, List<(Product Product, int Quantity)> Products)
    {
        public bool Has(IEnumerable<string> any) => any.Any(Words.Contains);
    }

    private sealed class OrderDraft
    {
        public string? CustomerId { get; set; }
        public string? Address { get; set; }
        public List<(string Sku, int Quantity)> Items { get; set; } = [];
        public string? AskingFor { get; set; }
    }

    private sealed class LocalConversation
    {
        public string Id { get; } = $"conv_{Guid.NewGuid():N}"[..17];
        public OrderDraft? Draft { get; set; }
        public PendingAction? Pending { get; set; }
        public bool AwaitingCancelId { get; set; }
        public DateTimeOffset LastActivity { get; set; }
    }

    private sealed class Turn(LocalConversation conv)
    {
        private readonly List<string> _reply = [];
        private readonly List<ToolCallDto> _tools = [];

        public void Say(string text) => _reply.Add(text);

        public void Log(string tool, IReadOnlyDictionary<string, JsonElement> input, ToolResult result) =>
            _tools.Add(new ToolCallDto(tool, JsonSerializer.Serialize(input), result.Content, result.IsError));

        public AgentResponse ToResponse() => new(
            conv.Id,
            conv.Pending is null ? AgentStatus.Completed : AgentStatus.AwaitingApproval,
            string.Join("\n\n", _reply),
            conv.Pending is null ? [] : [new PendingActionDto(conv.Pending.ActionId, conv.Pending.Tool, conv.Pending.Summary)],
            _tools);
    }
}
