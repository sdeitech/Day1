using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Backend.Models;

namespace Backend.Services;

/// <summary>
/// Rule-based stand-in for the LLM so the whole app works before an API key is configured.
/// It is still fully data-driven: the fields it asks for and the options it offers come from the domain's
/// RequiredFieldsJson / CatalogJson, and every action goes through the same BookingTools the real LLM uses.
/// </summary>
public class MockChatEngine(BookingTools tools) : IChatEngine
{
    public string Name => "mock";
    private const RegexOptions IC = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;

    // scoped service => one instance per request, so per-turn state can live in fields
    private TurnContext _turn = null!;
    private ChatSession _s = null!;
    private BusinessDomain _d = null!;
    private List<FieldDef> _fields = new();
    private Catalog _cat = new();
    private JsonObject? _catalogCache;

    public async Task<string> RespondAsync(ChatSession session, BusinessDomain domain, string message, TurnContext turn, CancellationToken ct)
    {
        _s = session; _d = domain; _turn = turn;
        _fields = DomainSchema.Fields(domain);
        _cat = DomainSchema.Catalog(domain);
        var st = session.Mock;
        var today = DateTime.Today;
        var text = message.Trim();

        var refMatch = Regex.Match(text, @"\bBK-?\s?(\d{3,})\b", IC);
        var bookingRef = refMatch.Success ? "BK-" + refMatch.Groups[1].Value : null;

        // ---------------------------------------------------------------- cancel
        if (Regex.IsMatch(text, @"\b(cancel|call off)\b", IC) || (st.WantsCancel && bookingRef != null))
        {
            if (bookingRef != null)
            {
                st.WantsCancel = false; st.ModifyRef = null;
                var r = await Call("CancelOrModifyBooking", new JsonObject { ["bookingReference"] = bookingRef, ["action"] = "cancel" });
                return Succeeded(r) ? $"Done - booking {r["bookingReference"]} has been cancelled. Is there anything else I can help you with?" : Failure(r);
            }
            if (_s.Collected.Count > 0 || st.AwaitingConfirmation)
            {
                Reset();
                return "No problem - I've discarded that draft booking. Is there anything else I can help you with?";
            }
            st.WantsCancel = true;
            return "Sure. What's the reference of the booking you'd like to cancel (for example BK-1042)?";
        }

        // ---------------------------------------------------------------- modify an existing booking
        var modifyWord = Regex.IsMatch(text, @"\b(reschedule|modify|change|update|move|postpone|edit)\b", IC);
        var modRef = bookingRef ?? st.ModifyRef;
        if (modRef != null && (modifyWord || st.ModifyRef != null))
        {
            var updates = Extract(text, today, f => f.Type is "date" or "time" or "choice", out _);
            if (updates.Count == 0)
            {
                st.ModifyRef = modRef;
                return $"What would you like to change on {modRef}? Tell me the new date, time or option.";
            }
            st.ModifyRef = null;
            var r = await Call("CancelOrModifyBooking", new JsonObject
            {
                ["bookingReference"] = modRef,
                ["action"] = "modify",
                ["updatedDetailsJson"] = ToJson(updates)
            });
            return Succeeded(r)
                ? $"All set - booking {r["bookingReference"]} has been updated and is now scheduled for {When(r["scheduledDateTime"]?.GetValue<string>())}. Anything else?"
                : Failure(r);
        }

        // ---------------------------------------------------------------- confirmation of the summary
        var isYes = Regex.IsMatch(text, @"^\s*(yes|yep|yeah|yup|y|sure|ok|okay|confirm|confirmed|correct|go ahead|book it|looks good|that'?s right|please do|do it|perfect)\b", IC);
        if (st.AwaitingConfirmation && isYes) return await CreateNow();

        // ---------------------------------------------------------------- collecting details
        var overwrite = st.AwaitingConfirmation || Regex.IsMatch(text, @"\b(change|instead|actually|make it|rather|update|switch)\b", IC);
        var pendingFields = _fields.Where(f => st.Pending.Contains(f.Key) && !_s.Collected.ContainsKey(f.Key)).ToList();
        Dictionary<string, string> ex;

        if (pendingFields.Count == 1 && pendingFields[0].Type == "text")
        {
            ex = new() { [pendingFields[0].Key] = text };          // the user is answering the one open question
        }
        else
        {
            ex = Extract(text, today, f => overwrite || !_s.Collected.ContainsKey(f.Key), out var rest);
            var targets = pendingFields.Where(f => f.IsFreeText && !ex.ContainsKey(f.Key)).ToList();
            if (targets.Count == 1)                                 // leftover words answer the open free-text question
            {
                var clean = TextUtil.Cleanup(Regex.Replace(rest,
                    @"\b(on|at|for|and|the|my|is|a|an|please|it|to|in|of|by|from|with|me|i|am|i'm|im|name|called)\b", " ", IC));
                var f = targets[0];
                if (f.Type == "name" && Regex.IsMatch(clean, @"^[A-Za-z][A-Za-z.'\- ]{1,40}$") && clean.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length <= 4)
                    ex[f.Key] = TextUtil.Capitalize(clean);
                else if (f.Type == "text" && clean.Length >= 2)
                    ex[f.Key] = TextUtil.Cleanup(rest);
            }
        }

        if (st.AwaitingConfirmation && ex.Count == 0)
        {
            st.AwaitingConfirmation = false;
            return "No problem - what would you like to change? You can tell me a new " +
                   string.Join(", ", _fields.Select(f => f.Label.ToLowerInvariant())) + ".";
        }

        var vr = await Call("ValidateBookingDetails", new JsonObject { ["domainId"] = _d.Id, ["extractedFieldsJson"] = ToJson(ex) });
        var issues = vr["issues"]?.AsArray() ?? new JsonArray();
        var sb = new StringBuilder();

        if (issues.Count > 0)
        {
            foreach (var i in issues) sb.AppendLine("Sorry - " + i!["message"]!.GetValue<string>());
            sb.AppendLine();
        }
        else if (ex.Count > 0)
        {
            var noted = ex.Where(kv => _s.Collected.ContainsKey(kv.Key))
                .Select(kv => $"{_fields.First(f => f.Key == kv.Key).Label}: {Display(_fields.First(f => f.Key == kv.Key), _s.Collected[kv.Key])}");
            sb.AppendLine("Got it - " + string.Join("; ", noted) + ".");
            sb.AppendLine();
        }
        else if (_s.Collected.Count == 0)
        {
            sb.AppendLine($"Hello! I'm the booking assistant for {_d.Name}. I can book, change or cancel appointments for you.");
            sb.AppendLine();
        }
        else
        {
            sb.AppendLine("Sorry, I didn't quite catch that.");
            sb.AppendLine();
        }

        sb.Append(await NextStep());
        return sb.ToString().Replace("\r\n", "\n").Trim();
    }

    // ------------------------------------------------------------------ next question or summary
    private async Task<string> NextStep()
    {
        var st = _s.Mock;
        var missing = _fields.Where(f => !_s.Collected.ContainsKey(f.Key)).ToList();

        if (missing.Count == 0)
        {
            st.AwaitingConfirmation = true;
            st.Pending.Clear();
            var lines = _fields.Select(f => $"- {f.Label}: {Display(f, _s.Collected[f.Key])}");
            return $"Here's a summary of your booking at {_d.Name}:\n{string.Join("\n", lines)}\n\nShall I confirm this booking? (yes / no)";
        }

        st.AwaitingConfirmation = false;
        var first = missing[0];
        var ask = new List<FieldDef> { first };
        var second = missing.Skip(1).FirstOrDefault(f => !(first.IsFreeText && f.IsFreeText));   // never ask 2 free-text answers at once
        if (second != null) ask.Add(second);
        st.Pending = ask.Select(f => f.Key).ToList();

        var qs = new List<string>();
        foreach (var f in ask) qs.Add(await Question(f));
        return ask.Count == 1 ? qs[0] : "I just need a couple more details:\n" + string.Join("\n", qs.Select((q, i) => $"{i + 1}) {q}"));
    }

    private async Task<string> Question(FieldDef f)
    {
        switch (f.Type)
        {
            case "name":
                return $"May I have the {f.Label.ToLowerInvariant()}?";
            case "date":
                return $"What {f.Label.ToLowerInvariant()} works for you? (e.g. tomorrow, Friday or 2026-12-18)";
            case "choice":
            {
                var cr = await Catalog("");
                var opts = new List<string>();
                if (f.ChoiceFrom == "items" && cr["items"] is JsonArray items)
                    opts = items.Select(i => $"{i!["name"]} ({cr["currency"]} {i["price"]:0.00})").ToList();
                else if (cr["providers"] is JsonArray provs)
                    opts = provs.Select(p => $"{p!["name"]} - {p["department"]}").ToList();
                return $"Which {f.Label.ToLowerInvariant()} would you like?" + (opts.Count > 0 ? "\n" + string.Join("\n", opts.Select(o => "   - " + o)) : "");
            }
            case "time":
            {
                var dateField = _fields.FirstOrDefault(x => x.Type == "date");
                if (dateField != null && _s.Collected.TryGetValue(dateField.Key, out var dv))
                {
                    var cr = await Catalog(dv);
                    var provField = _fields.FirstOrDefault(x => x.ChoiceFrom == "providers");
                    var chosen = provField != null && _s.Collected.TryGetValue(provField.Key, out var pv) ? pv : null;
                    var times = new SortedSet<string>();
                    foreach (var slot in cr["availability"] as JsonArray ?? new JsonArray())
                    {
                        var p = _cat.Providers.FirstOrDefault(x => x.Name == slot!["provider"]!.GetValue<string>());
                        if (chosen != null && p != null && !DomainSchema.Matches(chosen, p)) continue;
                        foreach (var t in slot!["availableTimes"]!.AsArray()) times.Add(t!.GetValue<string>());
                    }
                    if (times.Count > 0)
                        return $"What {f.Label.ToLowerInvariant()} would you like? Open slots on {TextUtil.Pretty(DateTime.Parse(dv))}: {string.Join(", ", times.Take(12))}.";
                }
                return $"What {f.Label.ToLowerInvariant()} would you like? (e.g. 10:00 AM)";
            }
            default:
                return string.IsNullOrWhiteSpace(f.Description)
                    ? $"Could you tell me the {f.Label.ToLowerInvariant()}?"
                    : $"{f.Label}? ({f.Description})";
        }
    }

    // ------------------------------------------------------------------ create booking after "yes"
    private async Task<string> CreateNow()
    {
        var nameField = _fields.FirstOrDefault(f => f.Type == "name");
        var customer = nameField != null && _s.Collected.TryGetValue(nameField.Key, out var n) ? n : "Guest";
        var dateField = _fields.FirstOrDefault(f => f.Type == "date");
        var timeField = _fields.FirstOrDefault(f => f.Type == "time");
        var iso = dateField != null && _s.Collected.TryGetValue(dateField.Key, out var dv)
            ? dv + (timeField != null && _s.Collected.TryGetValue(timeField.Key, out var tv) ? $"T{tv}:00" : "T00:00:00")
            : "";

        var r = await Call("CreateBooking", new JsonObject
        {
            ["domainId"] = _d.Id,
            ["customerName"] = customer,
            ["scheduledDateTime"] = iso,
            ["detailsJson"] = ToJson(_s.Collected)
        });

        if (Succeeded(r))
        {
            Reset();
            return $"Your booking is confirmed! Your reference is {r["bookingReference"]}.\n" +
                   $"Scheduled for {When(r["scheduledDateTime"]?.GetValue<string>())}. You can find it in the dashboard on the right. Is there anything else I can help with?";
        }

        _s.Mock.AwaitingConfirmation = false;
        foreach (var i in r["issues"] as JsonArray ?? new JsonArray()) _s.Collected.Remove(i!["field"]!.GetValue<string>());
        return Failure(r) + "\n\n" + await NextStep();
    }

    // ------------------------------------------------------------------ extraction
    /// <summary>Pulls date / time / name / choice values out of free text, guided by the domain's field schema.</summary>
    private Dictionary<string, string> Extract(string text, DateTime today, Func<FieldDef, bool> allow, out string rest)
    {
        var res = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        rest = text;

        var dateField = _fields.FirstOrDefault(f => f.Type == "date" && allow(f));
        if (dateField != null && TextUtil.TryFindDate(rest, today, out var date, out var r1))
        { res[dateField.Key] = date.ToString("yyyy-MM-dd"); rest = r1; }

        var timeField = _fields.FirstOrDefault(f => f.Type == "time" && allow(f));
        if (timeField != null && TextUtil.TryFindTime(rest, out var time, out var r2))
        { res[timeField.Key] = time; rest = r2; }

        var nameField = _fields.FirstOrDefault(f => f.Type == "name" && allow(f));
        if (nameField != null && TextUtil.FindName(rest, out var r3) is { } name)
        { res[nameField.Key] = name; rest = r3; }

        foreach (var f in _fields.Where(f => f.Type == "choice" && allow(f)))
            if (MatchChoice(rest, f) is { } v) res[f.Key] = v;

        return res;
    }

    /// <summary>Fuzzy-matches words in the message to the field's options using 4-letter word stems (dental ~ Dentistry).</summary>
    private string? MatchChoice(string text, FieldDef f)
    {
        var cands = DomainSchema.ChoiceCandidates(f, _cat);
        if (cands.Count == 0) return null;

        foreach (var c in cands.OrderByDescending(c => c.Text.Length))
            if (text.Contains(c.Value, StringComparison.OrdinalIgnoreCase)) return c.Value;

        static HashSet<string> Stems(string s) => Regex.Matches(s.ToLowerInvariant(), @"[a-z]{4,}")
            .Select(m => m.Value[..4]).ToHashSet();

        var user = Stems(text);
        var scored = cands.Select(c => (c.Value, Score: Stems(c.Text).Count(user.Contains))).Where(x => x.Score > 0).ToList();
        if (scored.Count == 0) return null;
        var best = scored.Max(x => x.Score);
        var winners = scored.Where(x => x.Score == best).Select(x => x.Value).Distinct().ToList();
        return winners.Count == 1 ? winners[0] : null;       // ambiguous => ask
    }

    // ------------------------------------------------------------------ small helpers
    private async Task<JsonObject> Catalog(string q)
    {
        if (q == "" && _catalogCache != null) return _catalogCache;
        var r = (await tools.ExecuteAsync("GetDomainCatalogOrSlots", new JsonObject { ["domainId"] = _d.Id, ["dateOrCategory"] = q }, _turn)).AsObject();
        if (q == "") _catalogCache = r;
        return r;
    }

    private async Task<JsonObject> Call(string name, JsonObject args) => (await tools.ExecuteAsync(name, args, _turn)).AsObject();

    private static bool Succeeded(JsonObject r) => r["success"]?.GetValue<bool>() ?? false;

    private static string Failure(JsonObject r)
    {
        var sb = new StringBuilder("Sorry, I couldn't do that. " + (r["error"]?.GetValue<string>() ?? ""));
        foreach (var i in r["issues"] as JsonArray ?? new JsonArray()) sb.Append(' ').Append(i!["message"]!.GetValue<string>());
        return sb.ToString().Replace("\r\n", "\n").Trim();
    }

    private static string When(string? iso) =>
        DateTime.TryParse(iso, out var dt)
            ? (dt.TimeOfDay == TimeSpan.Zero ? TextUtil.Pretty(dt) : $"{TextUtil.Pretty(dt)} at {dt:HH:mm}")
            : iso ?? "";

    private string Display(FieldDef f, string value)
    {
        if (f.Type == "date" && DateTime.TryParse(value, out var d)) return TextUtil.Pretty(d);
        if (f.Type == "choice" && f.ChoiceFrom == "items" && _cat.Items.FirstOrDefault(i => i.Name == value) is { } item)
            return $"{item.Name} ({_cat.Currency} {item.Price:0.00})";
        return value;
    }

    private static string ToJson(Dictionary<string, string> d)
    {
        var o = new JsonObject();
        foreach (var kv in d) o[kv.Key] = kv.Value;
        return o.ToJsonString();
    }

    private void Reset()
    {
        _s.Collected.Clear();
        _s.Mock.AwaitingConfirmation = false;
        _s.Mock.Pending.Clear();
    }
}
