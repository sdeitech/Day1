using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Backend.Data;
using Microsoft.EntityFrameworkCore;

namespace Backend.Services.Llm;

/// <summary>
/// Offline, rule-based stand-in for a real LLM. It drives the very same tool functions
/// (GetDomainCatalogOrSlots / ValidateBookingDetails / CreateBooking / CancelOrModifyBooking)
/// so the whole pipeline can be tested without an API key.
/// </summary>
public class MockLlmProvider(AppDbContext db) : ILlmProvider
{
    public string Name => "mock";

    /// <summary>False when the last message was something the rules could not interpret (e.g. a free-form question).</summary>
    public bool Understood { get; private set; } = true;
    /// <summary>The follow-up question the rules want to ask next.</summary>
    public string NextQuestion { get; private set; } = "";

    static readonly HashSet<string> FreeText = new(StringComparer.OrdinalIgnoreCase)
        { "PatientName", "CustomerName", "SymptomsOrReason", "DeliveryAddress", "CardMessage" };

    LlmRun _run = null!;
    int DomainId => _run.Domain.Id;
    bool IsClinic => _run.Domain.Category.Equals("Clinic", StringComparison.OrdinalIgnoreCase);
    SessionState St => _run.Context.State;

    public async Task<string> RunAsync(LlmRun run, CancellationToken ct)
    {
        _run = run;
        var msg = run.History[^1].Text.Trim();
        var lower = msg.ToLowerInvariant();

        // ---------- 1. existing booking: cancel / modify -------------------------------
        var refMatch = Regex.Match(msg, @"\bBK-?\s?(\d+)\b", RegexOptions.IgnoreCase);
        var wantsCancel = Regex.IsMatch(lower, @"\bcancel");
        var wantsModify = Regex.IsMatch(lower, @"reschedul|\bchange\b|modify|\bmove\b|\bupdate\b|\bedit\b");
        if (refMatch.Success && (wantsCancel || wantsModify))
        {
            var reference = "BK-" + refMatch.Groups[1].Value;
            if (wantsCancel)
            {
                var cr = await Call("CancelOrModifyBooking", new { bookingReference = reference, action = "cancel" });
                return Ok(cr) ? $"Done — booking {reference} has been cancelled. Is there anything else I can help you with?"
                              : $"I couldn't cancel that: {cr["error"]}";
            }
            var updates = Extract(msg, lower);
            updates.Remove("PatientName"); updates.Remove("CustomerName"); updates.Remove("SymptomsOrReason");
            if (updates.Count == 0)
                return IsClinic
                    ? $"Sure — what should I change on {reference}? For example a new date and time, e.g. “move it to Friday at 3 PM”."
                    : $"Sure — what should I change on {reference}? For example the delivery date, address or card message.";
            var r = await Call("CancelOrModifyBooking", new { bookingReference = reference, action = "modify", updatedDetailsJson = JsonSerializer.Serialize(updates) });
            return Ok(r)
                ? $"All set — booking {reference} was updated ({string.Join(", ", updates.Select(u => $"{Label(u.Key)}: {u.Value}"))}). Anything else?"
                : $"I couldn't update that: {r["error"]}";
        }
        if (wantsCancel && !refMatch.Success && St.Fields.Count == 0)
            return "I can cancel a booking for you — what is the booking reference (for example BK-1042)?";

        // ---------- 2. awaiting final confirmation -------------------------------------
        if (St.AwaitingConfirm)
        {
            if (Regex.IsMatch(lower, @"^\s*(yes|yep|yeah|yup|confirm|confirmed|sure|ok|okay|correct|go ahead|book it|please do|sounds good|that'?s right|looks good|perfect)\b"))
                return await CreateAsync();
            if (Regex.IsMatch(lower, @"^\s*(no|nope|nah|stop|wait|don'?t)\b"))
            {
                St.AwaitingConfirm = false;
                return "No problem — nothing has been booked. What would you like to change?";
            }
            // otherwise treat the message as an edit and re-summarise below
            St.AwaitingConfirm = false;
        }

        if (St.BookingDone) { /* handled by ChatService (progress reset before the turn) */ }

        // ---------- 3. extract fields ---------------------------------------------------
        var extracted = Extract(msg, lower);
        ApplyAskedFallback(msg, lower, extracted);

        var parts = new List<string>();

        // availability / catalog questions
        var asksAvailability = Regex.IsMatch(lower, @"\b(available|availability|slots?|free|open|menu|catalog|bouquets?|flowers|price|prices|cost|how much|what do you (have|offer)|options)\b");
        if (asksAvailability && !(extracted.ContainsKey("DoctorOrDepartment") && extracted.ContainsKey("PreferredTime")))
        {
            var filter = extracted.TryGetValue("PreferredDate", out var fd) ? fd
                : extracted.TryGetValue("DoctorOrDepartment", out var fp) ? fp : "";
            if (!IsClinic) filter = "";
            var r = await Call("GetDomainCatalogOrSlots", new { domainId = DomainId, dateOrCategory = filter });
            parts.Add(IsClinic ? FormatSlots(r, filter) : FormatCatalog(r));
        }

        var v = await Call("ValidateBookingDetails", new { domainId = DomainId, extractedFieldsJson = JsonSerializer.Serialize(extracted) });
        var missing = v["missing"]!.AsArray().Select(m => m!["key"]!.ToString()).ToList();

        if (missing.Count == 0)
        {
            var problem = await SanityCheckAsync();
            if (problem is null)
            {
                St.AwaitingConfirm = true;
                St.LastAsked = new();
                parts.Add(await SummaryAsync());
                return string.Join("\n\n", parts);
            }
            parts.Add(problem);
            v = await Call("ValidateBookingDetails", new { domainId = DomainId, extractedFieldsJson = "{}" });
            missing = v["missing"]!.AsArray().Select(m => m!["key"]!.ToString()).ToList();
        }
        else if (extracted.Count == 0 && St.Fields.Count == 0 && parts.Count == 0)
        {
            parts.Add(IsClinic
                ? $"Hello! I'm the virtual receptionist for {_run.Domain.Name}. I can book, change or cancel appointments — just tell me what you need (e.g. “dental checkup tomorrow at 10 AM”) or ask about available slots."
                : $"Hello! Welcome to {_run.Domain.Name} 🌸 I can take flower orders for delivery, or change/cancel an existing one — tell me what you'd like (e.g. “red roses for delivery on Friday”) or ask what bouquets we have.");
        }
        else if (extracted.Count > 0)
        {
            parts.Add("Thanks, I've noted that down: " + string.Join(", ", extracted.Select(e => $"{Label(e.Key)} — {e.Value}")) + ".");
        }

        Understood = extracted.Count > 0 || asksAvailability ||
            (!msg.EndsWith('?') && Regex.IsMatch(lower, @"^\s*(hi|hello|hey|good (morning|afternoon|evening)|thanks?|thank you|yes|no)\b|\b(book|appointment|order)\b"));
        NextQuestion = await NextQuestionAsync(missing, skipSlots: parts.Any(p => p.StartsWith("Sorry")));
        parts.Add(NextQuestion);
        return string.Join("\n\n", parts);
    }

    // ================================================================= confirm / create
    async Task<string> CreateAsync()
    {
        var f = St.Fields;
        var name = f.GetValueOrDefault("PatientName") ?? f.GetValueOrDefault("CustomerName") ?? "Guest";
        DateTime when;
        if (IsClinic)
            when = TextParsing.ParseDate(f["PreferredDate"])!.Value.ToDateTime(TextParsing.ParseTime(f["PreferredTime"])!.Value);
        else
            when = TextParsing.ParseDate(f["DeliveryDate"])!.Value.ToDateTime(new TimeOnly(10, 0));

        var details = new Dictionary<string, string>(f, StringComparer.OrdinalIgnoreCase);
        if (!IsClinic && await PriceOf(f["BouquetType"]) is decimal p) details["TotalPrice"] = p.ToString("0.00", CultureInfo.InvariantCulture);

        var r = await Call("CreateBooking", new
        {
            domainId = DomainId, customerName = name,
            scheduledDateTime = when.ToString("s"), detailsJson = JsonSerializer.Serialize(details)
        });
        if (!Ok(r))
        {
            St.AwaitingConfirm = false;
            if (IsClinic) St.Fields.Remove("PreferredTime"); else St.Fields.Remove("DeliveryDate");
            return $"I'm sorry, I couldn't complete that booking: {r["error"]}\nCould you pick a different {(IsClinic ? "time" : "date")}?";
        }
        var reference = r["bookingReference"]!.ToString();
        return IsClinic
            ? $"✅ You're booked! Your reference is {reference} — {FriendlyWhen(when)} with {St.Fields["DoctorOrDepartment"]}. Please arrive 10 minutes early. Anything else I can help with?"
            : $"🌸 Order confirmed! Your reference is {reference}. Your {St.Fields["BouquetType"]} will be delivered on {FriendlyDate(when)}. Anything else I can help with?";
    }

    async Task<string> SummaryAsync()
    {
        var f = St.Fields;
        var sb = new StringBuilder("Here's a summary of your booking:\n");
        foreach (var rf in ToolExecutor.RequiredFields(_run.Domain))
        {
            var val = f[rf.Key];
            if (rf.Key is "PreferredDate" or "DeliveryDate" && TextParsing.ParseDate(val) is DateOnly d) val = FriendlyDate(d.ToDateTime(TimeOnly.MinValue));
            if (rf.Key == "PreferredTime" && TextParsing.ParseTime(val) is TimeOnly t) val = t.ToString("h:mm tt", CultureInfo.InvariantCulture);
            sb.AppendLine($"• {rf.Label}: {val}");
        }
        if (!IsClinic && await PriceOf(f["BouquetType"]) is decimal p) sb.AppendLine($"• Total: ${p:0.00}");
        sb.Append("\nShall I go ahead and confirm this? (yes / no — or tell me what to change)");
        return sb.ToString();
    }

    /// <summary>Checks the complete booking against the real data. Returns a message if something is wrong.</summary>
    async Task<string?> SanityCheckAsync()
    {
        var f = St.Fields;
        if (IsClinic)
        {
            var date = TextParsing.ParseDate(f["PreferredDate"]);
            var time = TextParsing.ParseTime(f["PreferredTime"]);
            if (date is null) { St.Fields.Remove("PreferredDate"); return "I couldn't understand that date."; }
            if (time is null) { St.Fields.Remove("PreferredTime"); return "I couldn't understand that time."; }
            if (date < DateOnly.FromDateTime(DateTime.Today)) { St.Fields.Remove("PreferredDate"); return "That date is in the past."; }

            var r = await Call("GetDomainCatalogOrSlots", new { domainId = DomainId, dateOrCategory = date.Value.ToString("yyyy-MM-dd") });
            var slots = r["availableSlots"]!.AsArray().Select(s => s!).Where(s => MatchesProvider(s, f["DoctorOrDepartment"])).ToList();
            var hhmm = time.Value.ToString("HH:mm");
            if (slots.Any(s => s["time"]!.ToString() == hhmm)) return null;

            St.Fields.Remove("PreferredTime");
            var times = slots.Select(s => s["time"]!.ToString()).ToList();
            return times.Count > 0
                ? $"Sorry, {f["DoctorOrDepartment"]} has no opening at {hhmm} on {FriendlyDate(date.Value.ToDateTime(TimeOnly.MinValue))}. Free times that day: {string.Join(", ", times)}."
                : $"Sorry, {f["DoctorOrDepartment"]} has no free appointments on {FriendlyDate(date.Value.ToDateTime(TimeOnly.MinValue))} (we're closed on Sundays).";
        }
        else
        {
            var date = TextParsing.ParseDate(f["DeliveryDate"]);
            if (date is null) { St.Fields.Remove("DeliveryDate"); return "I couldn't understand that delivery date."; }
            if (date <= DateOnly.FromDateTime(DateTime.Today)) { St.Fields.Remove("DeliveryDate"); return "We can't do same-day or past deliveries — please choose a later date."; }
            if (date.Value.DayOfWeek == DayOfWeek.Sunday) { St.Fields.Remove("DeliveryDate"); return "We don't deliver on Sundays — please pick another day."; }
            return null;
        }
    }

    // ================================================================= asking
    async Task<string> NextQuestionAsync(List<string> missing, bool skipSlots = false)
    {
        var ask = new List<string>();
        foreach (var key in missing)
        {
            if (ask.Count == 2) break;
            if (ask.Count == 1 && FreeText.Contains(key) && FreeText.Contains(ask[0])) continue;
            ask.Add(key);
        }
        St.LastAsked = ask;

        var f = St.Fields;
        var phrases = ask.Select(k => Prompt(k)).ToList();
        var sb = new StringBuilder("To continue, could you tell me " + string.Join(" and ", phrases) + "?");

        if (!skipSlots && ask.Contains("PreferredTime") && f.TryGetValue("PreferredDate", out var date) && f.TryGetValue("DoctorOrDepartment", out var prov))
        {
            var r = await Call("GetDomainCatalogOrSlots", new { domainId = DomainId, dateOrCategory = date });
            var times = r["availableSlots"]!.AsArray().Select(s => s!).Where(s => MatchesProvider(s, prov)).Select(s => s["time"]!.ToString()).ToList();
            sb.Append(times.Count > 0 ? $"\n\nAvailable times for {prov} on {FriendlyDate(TextParsing.ParseDate(date)!.Value.ToDateTime(TimeOnly.MinValue))}: {string.Join(", ", times)}."
                                      : $"\n\n{prov} has no free times on that date — you may want to pick another day.");
        }
        if (ask.Contains("BouquetType"))
        {
            var r = await Call("GetDomainCatalogOrSlots", new { domainId = DomainId, dateOrCategory = "" });
            sb.Append("\n\n" + FormatCatalog(r));
        }
        return sb.ToString();
    }

    string Prompt(string key) => key switch
    {
        "PatientName" => "the patient's full name",
        "DoctorOrDepartment" => "which department or doctor you'd like (General Medicine – Dr. Sarah Lee, Cardiology – Dr. Raj Patel, Dentistry – Dr. Emily Chen)",
        "PreferredDate" => "what date suits you",
        "PreferredTime" => "what time you'd prefer",
        "SymptomsOrReason" => "the reason for the visit",
        "CustomerName" => "your name",
        "BouquetType" => "which bouquet you'd like",
        "DeliveryAddress" => "the delivery address",
        "DeliveryDate" => "the delivery date",
        "CardMessage" => "what the gift card should say (or “none”)",
        _ => Label(key)
    };

    // ================================================================= extraction
    Dictionary<string, string> Extract(string msg, string lower)
    {
        var r = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var name = ExtractName(msg);

        if (TextParsing.ParseDate(lower) is DateOnly d) r[IsClinic ? "PreferredDate" : "DeliveryDate"] = d.ToString("yyyy-MM-dd");

        if (IsClinic)
        {
            if (name != null) r["PatientName"] = name;
            if (TextParsing.ParseTime(lower) is TimeOnly t) r["PreferredTime"] = t.ToString("HH:mm");
            var dept = Department(lower);
            if (dept != null) r["DoctorOrDepartment"] = dept;

            var reason = Regex.Match(msg, @"(?:reason|symptoms?)(?: is| are| being)?\s*[:\-]?\s*(.+)$|because\s+(.+)$", RegexOptions.IgnoreCase);
            if (reason.Success) r["SymptomsOrReason"] = (reason.Groups[1].Success ? reason.Groups[1].Value : reason.Groups[2].Value).Trim().TrimEnd('.');
            else
            {
                var kw = Regex.Match(lower, @"\b(?:(dental|annual|routine|regular|follow[- ]?up)\s+)?(check-?up|toothache|tooth ?ache|cleaning|fever|cold|cough|headache|back pain|chest pain|stomach ?ache|rash|consultation|follow[- ]?up|root canal|filling|migraine|sore throat|flu)\b");
                if (kw.Success) r["SymptomsOrReason"] = Cap(kw.Value.Trim());
            }
        }
        else
        {
            if (name != null) r["CustomerName"] = name;
            var normalized = lower.Replace("&", " and ");
            var best = db.CatalogItems.Where(i => i.DomainId == DomainId).AsEnumerable()
                .Select(i => (Item: i, Len: i.Keywords.Split(',').Where(k => normalized.Contains(k.Trim())).Select(k => k.Trim().Length).DefaultIfEmpty(0).Max()))
                .Where(x => x.Len > 0).OrderByDescending(x => x.Len).FirstOrDefault();
            if (best.Item != null) r["BouquetType"] = best.Item.Name;

            var addr = Regex.Match(msg, @"(?:address(?: is)?|deliver(?:ed|y)? to|send (?:it |them )?to|ship(?:ped)? to)\s*[:\-]?\s*(.+?)(?=\s+(?:on|for|with|and (?:the )?card)\b|\.?\s*$)", RegexOptions.IgnoreCase);
            if (addr.Success && Regex.IsMatch(addr.Groups[1].Value, @"\d")) r["DeliveryAddress"] = addr.Groups[1].Value.Trim().TrimEnd('.');
            else
            {
                var street = Regex.Match(msg, @"\d{1,5}\s+[A-Za-z][A-Za-z0-9 .'-]{2,40}\b(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|blvd|boulevard|way|court|ct|place|pl)\b\.?(?:,\s*[A-Za-z0-9 .'-]+){0,3}", RegexOptions.IgnoreCase);
                if (street.Success) r["DeliveryAddress"] = street.Value.Trim();
            }

            var card = Regex.Match(msg, @"(?:card(?: message)?(?: says| should say| reads| saying)?|message(?: is)?|saying|says|note)\s*[:\-]\s*[""“']?(.+?)[""”']?\s*$|(?:card (?:says|should say|reads)|saying|with the message)\s+[""“']?(.+?)[""”']?\s*$", RegexOptions.IgnoreCase);
            if (card.Success) r["CardMessage"] = (card.Groups[1].Success ? card.Groups[1].Value : card.Groups[2].Value).Trim();
        }
        return r;
    }

    /// <summary>If the assistant just asked for a single free-text field and the user answered plainly, use the whole reply.</summary>
    void ApplyAskedFallback(string msg, string lower, Dictionary<string, string> extracted)
    {
        var asked = St.LastAsked.Where(k => FreeText.Contains(k) && !extracted.ContainsKey(k) && !St.Fields.ContainsKey(k)).ToList();
        if (asked.Count != 1) return;
        var key = asked[0];
        var clean = msg.Trim().Trim('"', '“', '”').Trim();
        if (clean.Length == 0 || clean.EndsWith('?')) return;   // a question is not an answer

        if (key is "PatientName" or "CustomerName")
        {
            var lead = Regex.Match(msg, @"^([A-Z][a-z'\-]+(?:\s[A-Z][a-z'\-]+){0,2})\s*[,;]");
            if (lead.Success) { extracted[key] = lead.Groups[1].Value; return; }
            if (extracted.Count == 0 && clean.Split(' ').Length <= 4 && !Regex.IsMatch(lower, @"\b(what|how|when|can|do|does|is|are)\b"))
                extracted[key] = Regex.Replace(clean, @"[.!]+$", "");
            return;
        }
        if (extracted.Count > 0) return;
        if (key == "CardMessage" && Regex.IsMatch(lower, @"^(no|none|nothing|skip|no card|no message|n/a)\W*$")) { extracted[key] = "none"; return; }
        extracted[key] = clean;
    }

    static string? ExtractName(string msg)
    {
        var m = Regex.Match(msg, @"(?i:my name is|my name's|i am|i'm|this is|name is|name:|call me|patient is|patient name is|for)\s+([A-Z][a-zA-Z'\-]+(?:\s+[A-Z][a-zA-Z'\-]+){0,2})");
        if (!m.Success) return null;
        var name = m.Groups[1].Value;
        var bad = new[] { "I", "Friday", "Monday", "Tuesday", "Wednesday", "Thursday", "Saturday", "Sunday", "Dr", "Tomorrow", "Today", "BK" };
        var words = name.Split(' ').TakeWhile(w => !bad.Contains(w)).ToList();
        return words.Count == 0 ? null : string.Join(' ', words);
    }

    static string? Department(string lower)
    {
        if (Regex.IsMatch(lower, @"dental|dentist|tooth|teeth|root canal|\bemily\b|\bchen\b")) return "Dentistry";
        if (Regex.IsMatch(lower, @"cardio|heart|chest pain|\bpatel\b|\braj\b")) return "Cardiology";
        if (Regex.IsMatch(lower, @"general|\bgp\b|physician|family doctor|fever|cough|\bcold\b|\bflu\b|headache|\bsarah\b|\blee\b")) return "General Medicine";
        return null;
    }

    // ================================================================= formatting
    static string FormatSlots(JsonNode r, string filter)
    {
        var slots = r["availableSlots"]!.AsArray().Select(s => s!).ToList();
        if (slots.Count == 0) return "I couldn't find any free slots for that — try another date or department.";
        var sb = new StringBuilder();
        if (TextParsing.ParseDate(filter) is DateOnly d)
        {
            sb.AppendLine($"Free slots on {FriendlyDate(d.ToDateTime(TimeOnly.MinValue))}:");
            foreach (var g in slots.GroupBy(s => $"{s["doctor"]} ({s["department"]})"))
                sb.AppendLine($"• {g.Key}: {string.Join(", ", g.Select(s => s["time"]!.ToString()))}");
        }
        else
        {
            sb.AppendLine("Next free slots:");
            foreach (var g in slots.GroupBy(s => s["date"]!.ToString()).Take(4))
                sb.AppendLine($"• {FriendlyDate(DateTime.Parse(g.Key))}: {string.Join(", ", g.Select(s => s["time"]!.ToString()).Take(8))}");
        }
        return sb.ToString().TrimEnd();
    }

    static string FormatCatalog(JsonNode r)
    {
        var sb = new StringBuilder("Our bouquets:\n");
        foreach (var i in r["items"]!.AsArray())
            sb.AppendLine($"• {i!["name"]} — ${(decimal)i["price"]!:0.00}: {i["description"]}");
        return sb.ToString().TrimEnd();
    }

    static string FriendlyDate(DateTime d) => d.ToString("ddd, d MMM yyyy", CultureInfo.InvariantCulture);
    static string FriendlyWhen(DateTime d) => d.ToString("ddd, d MMM yyyy 'at' h:mm tt", CultureInfo.InvariantCulture);
    static string Cap(string s) => s.Length == 0 ? s : char.ToUpper(s[0]) + s[1..];
    string Label(string key) => ToolExecutor.RequiredFields(_run.Domain).FirstOrDefault(x => x.Key == key)?.Label ?? key;

    static bool MatchesProvider(JsonNode slot, string provider) =>
        slot["department"]!.ToString().Equals(provider, StringComparison.OrdinalIgnoreCase) ||
        slot["doctor"]!.ToString().Equals(provider, StringComparison.OrdinalIgnoreCase);

    async Task<decimal?> PriceOf(string bouquet) =>
        await db.CatalogItems.Where(i => i.DomainId == DomainId && i.Name == bouquet).Select(i => (decimal?)i.Price).FirstOrDefaultAsync();

    static bool Ok(JsonNode r) => r["success"] is null || r["success"]!.GetValue<bool>();

    async Task<JsonNode> Call(string tool, object args)
    {
        var json = await _run.Tools.ExecuteAsync(tool, JsonSerializer.Serialize(args), _run.Context);
        return JsonNode.Parse(json)!;
    }
}
