using System.Text.Json.Nodes;
using Backend.Data;
using Backend.Models;
using Microsoft.EntityFrameworkCore;

namespace Backend.Services;

/// <summary>
/// The four C# tools exposed to the LLM (and re-used by the Mock LLM, so both paths execute identical logic).
/// Every tool takes a JSON object of arguments and returns a JSON result; errors are returned, never thrown,
/// so the model can read them and recover.
/// </summary>
public class BookingTools(AppDbContext db)
{
    private const StringComparison OIC = StringComparison.OrdinalIgnoreCase;

    // ------------------------------------------------------------------ definitions (Anthropic tool schema)
    private const string DefinitionsJson = """
    [
      {
        "name": "GetDomainCatalogOrSlots",
        "description": "Look up what the business offers. For businesses with appointment slots, pass a date to get the open time slots per provider on that date. For businesses with a catalog (bouquets, salon services), returns items and prices, optionally filtered by category/name. Call this before offering or accepting a time, doctor/department, or catalog item.",
        "input_schema": {
          "type": "object",
          "properties": {
            "domainId": { "type": "integer", "description": "The business domain id." },
            "dateOrCategory": { "type": "string", "description": "A date (yyyy-MM-dd) to see open slots, OR an item category/name to filter the catalog. Empty = everything." }
          },
          "required": ["domainId"]
        }
      },
      {
        "name": "ValidateBookingDetails",
        "description": "Records the booking fields extracted from the conversation so far and checks whether every required field for this business has been collected and is valid (e.g. slot is free, date not in the past). Returns missing fields and any issues. Call it whenever the user gives new details.",
        "input_schema": {
          "type": "object",
          "properties": {
            "domainId": { "type": "integer" },
            "extractedFieldsJson": { "type": "string", "description": "JSON object of field key -> value, using the exact required-field keys. Dates as yyyy-MM-dd, times as HH:mm (24h)." }
          },
          "required": ["domainId", "extractedFieldsJson"]
        }
      },
      {
        "name": "CreateBooking",
        "description": "Saves the booking and returns the booking reference (e.g. BK-1042). ONLY call after all required fields are valid AND the user has explicitly confirmed the final summary.",
        "input_schema": {
          "type": "object",
          "properties": {
            "domainId": { "type": "integer" },
            "customerName": { "type": "string" },
            "scheduledDateTime": { "type": "string", "description": "ISO 8601 date-time of the appointment/delivery, e.g. 2026-12-18T10:00:00." },
            "detailsJson": { "type": "string", "description": "JSON object with ALL required fields (key -> value)." }
          },
          "required": ["domainId", "customerName", "scheduledDateTime", "detailsJson"]
        }
      },
      {
        "name": "CancelOrModifyBooking",
        "description": "Cancels an existing booking, or modifies it by merging updated details. Needs the booking reference (e.g. BK-1042). Confirm with the user before cancelling.",
        "input_schema": {
          "type": "object",
          "properties": {
            "bookingReference": { "type": "string", "description": "e.g. BK-1042" },
            "action": { "type": "string", "enum": ["cancel", "modify"] },
            "updatedDetailsJson": { "type": "string", "description": "For modify: JSON object of the fields to change (key -> new value). Empty for cancel." },
            "newScheduledDateTime": { "type": "string", "description": "Optional ISO 8601 date-time if the schedule changes." }
          },
          "required": ["bookingReference", "action"]
        }
      }
    ]
    """;

    public static JsonArray Definitions() => JsonNode.Parse(DefinitionsJson)!.AsArray();

    // ------------------------------------------------------------------ dispatcher
    public async Task<JsonNode> ExecuteAsync(string name, JsonObject args, TurnContext turn)
    {
        JsonNode result;
        try
        {
            result = name switch
            {
                "GetDomainCatalogOrSlots" => await GetCatalog(args, turn),
                "ValidateBookingDetails" => await Validate(args, turn),
                "CreateBooking" => await Create(args, turn),
                "CancelOrModifyBooking" => await CancelOrModify(args, turn),
                _ => new JsonObject { ["error"] = $"Unknown tool '{name}'." }
            };
        }
        catch (Exception ex)
        {
            result = new JsonObject { ["error"] = ex.Message };
        }
        turn.Calls.Add(new ToolCallInfo(name, args.DeepClone(), result.DeepClone()));
        return result;
    }

    // ------------------------------------------------------------------ tool 1: catalog / slots
    private async Task<JsonNode> GetCatalog(JsonObject a, TurnContext t)
    {
        var d = await DomainFor(t);
        var cat = DomainSchema.Catalog(d);
        var fields = DomainSchema.Fields(d);
        var q = GetStr(a, "dateOrCategory")?.Trim() ?? "";
        var date = TextUtil.ParseDate(q, DateTime.Today);
        var res = new JsonObject { ["domain"] = d.Name };

        if (cat.Items.Count > 0)
        {
            IEnumerable<CatalogItem> items = cat.Items;
            if (q.Length > 0 && date == null)
            {
                var filtered = items.Where(i => i.Name.Contains(q, OIC) || i.Category.Contains(q, OIC) || q.Contains(i.Category, OIC)).ToList();
                if (filtered.Count > 0) items = filtered;
                else res["note"] = $"Nothing matched '{q}', showing the full catalog.";
            }
            res["currency"] = cat.Currency;
            res["items"] = new JsonArray(items.Select(i => (JsonNode)new JsonObject
            { ["name"] = i.Name, ["category"] = i.Category, ["price"] = i.Price }).ToArray());
        }

        if (cat.Times.Count > 0)
        {
            if (date == null)
            {
                res["availability"] = "Pass a date (yyyy-MM-dd) in dateOrCategory to see open time slots.";
                res["allTimes"] = new JsonArray(cat.Times.Select(x => (JsonNode)x).ToArray());
                res["providers"] = new JsonArray(cat.Providers.Select(p => (JsonNode)new JsonObject
                { ["name"] = p.Name, ["department"] = p.Department }).ToArray());
            }
            else
            {
                res["date"] = date.Value.ToString("yyyy-MM-dd");
                res["dayOfWeek"] = date.Value.DayOfWeek.ToString();
                if (date.Value < DateTime.Today) res["note"] = "That date is in the past.";
                else if (IsClosed(cat, date.Value)) res["note"] = $"Closed on {date.Value.DayOfWeek}s.";
                var slots = await Availability(d, cat, fields, date.Value, null);
                res["availability"] = new JsonArray(slots.Select(s => (JsonNode)new JsonObject
                {
                    ["provider"] = s.P?.Name ?? "Any available staff",
                    ["department"] = s.P?.Department ?? "",
                    ["availableTimes"] = new JsonArray(s.Times.Select(x => (JsonNode)x).ToArray())
                }).ToArray());
            }
        }

        if (cat.Items.Count == 0 && cat.Times.Count == 0) res["note"] = "No catalog configured for this business.";
        return res;
    }

    // ------------------------------------------------------------------ tool 2: validate
    private async Task<JsonNode> Validate(JsonObject a, TurnContext t)
    {
        var d = await DomainFor(t);
        var fields = DomainSchema.Fields(d);
        var cat = DomainSchema.Catalog(d);
        var collected = t.Session.Collected;

        foreach (var kv in ParseDetails(a["extractedFieldsJson"]))
            collected[Canon(fields, kv.Key)] = kv.Value;
        Normalize(collected, fields, cat);

        var issues = await Issues(d, collected, null);
        foreach (var i in issues) collected.Remove(i.Field);   // invalid values are not "collected"
        var missing = fields.Where(f => !collected.ContainsKey(f.Key)).ToList();

        return new JsonObject
        {
            ["isComplete"] = missing.Count == 0 && issues.Count == 0,
            ["missingFields"] = new JsonArray(missing.Select(f => (JsonNode)new JsonObject
            { ["key"] = f.Key, ["label"] = f.Label, ["type"] = f.Type, ["description"] = f.Description }).ToArray()),
            ["issues"] = IssuesJson(issues),
            ["collected"] = ToJsonObject(collected)
        };
    }

    // ------------------------------------------------------------------ tool 3: create
    private async Task<JsonNode> Create(JsonObject a, TurnContext t)
    {
        var d = await DomainFor(t);
        var fields = DomainSchema.Fields(d);
        var cat = DomainSchema.Catalog(d);

        var dict = new Dictionary<string, string>(t.Session.Collected, StringComparer.OrdinalIgnoreCase);
        foreach (var kv in ParseDetails(a["detailsJson"])) dict[Canon(fields, kv.Key)] = kv.Value;

        var customer = GetStr(a, "customerName")?.Trim();
        var nameField = fields.FirstOrDefault(f => f.Type == "name");
        if (nameField != null)
        {
            if (!string.IsNullOrWhiteSpace(customer) && !dict.ContainsKey(nameField.Key)) dict[nameField.Key] = customer;
            else if (string.IsNullOrWhiteSpace(customer) && dict.TryGetValue(nameField.Key, out var nv)) customer = nv;
        }
        Normalize(dict, fields, cat);

        var missing = fields.Where(f => !dict.ContainsKey(f.Key)).ToList();
        if (missing.Count > 0)
            return new JsonObject
            {
                ["success"] = false,
                ["error"] = "Cannot create booking: required fields are missing. Collect them from the user first.",
                ["missingFields"] = new JsonArray(missing.Select(f => (JsonNode)f.Key).ToArray())
            };

        var issues = await Issues(d, dict, null);
        if (issues.Count > 0)
            return new JsonObject { ["success"] = false, ["error"] = "Cannot create booking: some values are invalid.", ["issues"] = IssuesJson(issues) };

        var when = ComputeWhen(dict, fields, GetStr(a, "scheduledDateTime"));
        if (when == null)
            return new JsonObject { ["success"] = false, ["error"] = "Could not work out the scheduled date/time. Provide scheduledDateTime in ISO 8601 format." };

        var booking = new Booking
        {
            DomainId = d.Id,
            Reference = "PENDING-" + Guid.NewGuid().ToString("N")[..8],
            CustomerName = string.IsNullOrWhiteSpace(customer) ? "Guest" : customer!,
            ScheduledDateTime = when.Value,
            DetailsJson = ToJsonObject(dict).ToJsonString(),
            Status = "Confirmed",
            CreatedAt = DateTime.Now
        };
        db.Bookings.Add(booking);
        await db.SaveChangesAsync();
        booking.Reference = $"BK-{1041 + booking.Id}";   // first booking => BK-1042
        await db.SaveChangesAsync();

        t.Booking = booking;
        t.Session.Collected.Clear();
        return new JsonObject
        {
            ["success"] = true,
            ["bookingReference"] = booking.Reference,
            ["status"] = booking.Status,
            ["scheduledDateTime"] = booking.ScheduledDateTime.ToString("yyyy-MM-ddTHH:mm:ss"),
            ["business"] = d.Name,
            ["details"] = ToJsonObject(dict)
        };
    }

    // ------------------------------------------------------------------ tool 4: cancel / modify
    private async Task<JsonNode> CancelOrModify(JsonObject a, TurnContext t)
    {
        var rawRef = GetStr(a, "bookingReference")?.Trim().ToUpperInvariant() ?? "";
        var digits = new string(rawRef.Where(char.IsDigit).ToArray());
        var reference = digits.Length > 0 ? $"BK-{digits}" : rawRef;

        var b = await db.Bookings.Include(x => x.Domain).FirstOrDefaultAsync(x => x.Reference == reference);
        if (b == null) return new JsonObject { ["success"] = false, ["error"] = $"No booking found with reference '{reference}'." };
        if (b.DomainId != t.Session.DomainId)
            return new JsonObject { ["success"] = false, ["error"] = $"Booking {reference} belongs to a different business ({b.Domain?.Name}); it cannot be changed from this chat." };

        var action = (GetStr(a, "action") ?? "").Trim().ToLowerInvariant();
        if (action == "cancel")
        {
            var already = b.Status == "Cancelled";
            b.Status = "Cancelled";
            b.UpdatedAt = DateTime.Now;
            await db.SaveChangesAsync();
            t.Booking = b;
            return new JsonObject { ["success"] = true, ["bookingReference"] = b.Reference, ["status"] = b.Status, ["message"] = already ? "Booking was already cancelled." : "Booking cancelled." };
        }

        if (action != "modify")
            return new JsonObject { ["success"] = false, ["error"] = "action must be 'cancel' or 'modify'." };
        if (b.Status == "Cancelled")
            return new JsonObject { ["success"] = false, ["error"] = $"Booking {reference} is cancelled and cannot be modified. Create a new booking instead." };

        var d = b.Domain!;
        var fields = DomainSchema.Fields(d);
        var cat = DomainSchema.Catalog(d);
        var dict = ParseDetails(JsonNode.Parse(b.DetailsJson));
        var updates = ParseDetails(a["updatedDetailsJson"]);
        foreach (var kv in updates) dict[Canon(fields, kv.Key)] = kv.Value;
        Normalize(dict, fields, cat);

        var issues = await Issues(d, dict, b.Id);
        if (issues.Count > 0)
            return new JsonObject { ["success"] = false, ["error"] = "Cannot modify booking: some values are invalid.", ["issues"] = IssuesJson(issues) };

        var when = ComputeWhen(dict, fields, GetStr(a, "newScheduledDateTime")) ?? b.ScheduledDateTime;
        b.ScheduledDateTime = when;
        b.DetailsJson = ToJsonObject(dict).ToJsonString();
        var nameField = fields.FirstOrDefault(f => f.Type == "name");
        if (nameField != null && dict.TryGetValue(nameField.Key, out var nm)) b.CustomerName = nm;
        b.UpdatedAt = DateTime.Now;
        await db.SaveChangesAsync();

        t.Booking = b;
        return new JsonObject
        {
            ["success"] = true,
            ["bookingReference"] = b.Reference,
            ["status"] = b.Status,
            ["scheduledDateTime"] = b.ScheduledDateTime.ToString("yyyy-MM-ddTHH:mm:ss"),
            ["details"] = ToJsonObject(dict)
        };
    }

    // ------------------------------------------------------------------ validation helpers
    private record Issue(string Field, string Message);

    private static JsonArray IssuesJson(List<Issue> issues) =>
        new(issues.Select(i => (JsonNode)new JsonObject { ["field"] = i.Field, ["message"] = i.Message }).ToArray());

    private async Task<List<Issue>> Issues(BusinessDomain d, Dictionary<string, string> dict, int? excludeId)
    {
        var issues = new List<Issue>();
        var fields = DomainSchema.Fields(d);
        var cat = DomainSchema.Catalog(d);
        var today = DateTime.Today;

        // choice fields must match something real
        foreach (var f in fields.Where(x => x.Type == "choice"))
        {
            if (!dict.TryGetValue(f.Key, out var v)) continue;
            if (f.ChoiceFrom == "providers" && cat.Providers.Count > 0 && !cat.Providers.Any(p => DomainSchema.Matches(v, p)))
                issues.Add(new Issue(f.Key, $"'{v}' is not available. Options: {string.Join(", ", cat.Providers.Select(p => $"{p.Name} ({p.Department})"))}."));
            if (f.ChoiceFrom == "items" && cat.Items.Count > 0 && !cat.Items.Any(i => ItemMatches(v, i)))
                issues.Add(new Issue(f.Key, $"'{v}' is not in the catalog. Options: {string.Join(", ", cat.Items.Select(i => i.Name))}."));
        }

        var dateField = fields.FirstOrDefault(f => f.Type == "date");
        var timeField = fields.FirstOrDefault(f => f.Type == "time");
        if (dateField == null || !dict.TryGetValue(dateField.Key, out var dv)) return issues;

        var date = TextUtil.ParseDate(dv, today);
        if (date == null) { issues.Add(new Issue(dateField.Key, $"'{dv}' is not a valid date (use yyyy-MM-dd).")); return issues; }
        if (date.Value < today) { issues.Add(new Issue(dateField.Key, $"{date:yyyy-MM-dd} is in the past.")); return issues; }
        if (IsClosed(cat, date.Value)) { issues.Add(new Issue(dateField.Key, $"We are closed on {date.Value.DayOfWeek}s. Please pick another day.")); return issues; }
        if (cat.Times.Count == 0 || timeField == null) return issues;

        var avail = await Availability(d, cat, fields, date.Value, excludeId);

        // narrow to the chosen provider, if the schema has one
        var provField = fields.FirstOrDefault(f => f.ChoiceFrom == "providers");
        if (provField != null && dict.TryGetValue(provField.Key, out var pv))
            avail = avail.Where(x => x.P != null && DomainSchema.Matches(pv, x.P)).ToList();

        if (!dict.TryGetValue(timeField.Key, out var tv))
        {
            if (avail.All(x => x.Times.Count == 0))
                issues.Add(new Issue(dateField.Key, $"No free slots on {date:yyyy-MM-dd}. Please pick another date."));
            return issues;
        }

        var time = TextUtil.NormTime(tv);
        if (time == null) { issues.Add(new Issue(timeField.Key, $"'{tv}' is not a valid time (use HH:mm).")); return issues; }
        if (avail.Any(x => x.Times.Contains(time))) return issues;

        var alts = avail.SelectMany(x => x.Times).Distinct().OrderBy(x => x).Take(8).ToList();
        if (alts.Count == 0) issues.Add(new Issue(dateField.Key, $"No free slots on {date:yyyy-MM-dd}. Please pick another date."));
        else issues.Add(new Issue(timeField.Key, $"{time} is not available on {date:yyyy-MM-dd}. Free times: {string.Join(", ", alts)}."));
        return issues;
    }

    private static bool IsClosed(Catalog cat, DateTime date) =>
        cat.ClosedDays.Any(c => string.Equals(c, date.DayOfWeek.ToString(), StringComparison.OrdinalIgnoreCase));

    private static bool ItemMatches(string v, CatalogItem i) =>
        i.Name.Equals(v, OIC) || i.Name.Contains(v, OIC) || v.Contains(i.Name, OIC);

    private async Task<List<(Provider? P, List<string> Times)>> Availability(
        BusinessDomain d, Catalog cat, List<FieldDef> fields, DateTime date, int? excludeId)
    {
        var result = new List<(Provider?, List<string>)>();
        if (date < DateTime.Today || IsClosed(cat, date)) return result;

        var start = date.Date; var end = start.AddDays(1);
        var bookings = await db.Bookings
            .Where(b => b.DomainId == d.Id && b.Status == "Confirmed" && b.ScheduledDateTime >= start && b.ScheduledDateTime < end
                        && (excludeId == null || b.Id != excludeId))
            .ToListAsync();

        var provKey = fields.FirstOrDefault(f => f.ChoiceFrom == "providers")?.Key;
        var taken = bookings.Select(b =>
        {
            var det = ParseDetails(JsonNode.Parse(b.DetailsJson));
            return (Time: b.ScheduledDateTime.ToString("HH:mm"), Prov: provKey != null && det.TryGetValue(provKey, out var pv) ? pv : null);
        }).ToList();

        var now = DateTime.Now;
        bool Future(string time) => date.Date > now.Date || TimeSpan.Parse(time) > now.TimeOfDay;

        if (provKey != null && cat.Providers.Count > 0)
        {
            foreach (var p in cat.Providers)
                result.Add((p, cat.Times.Where(x => Future(x) && !taken.Any(k => k.Time == x && DomainSchema.Matches(k.Prov, p))).ToList()));
        }
        else
        {
            var capacity = Math.Max(1, cat.Providers.Count);   // e.g. salon: one booking per stylist per slot
            result.Add((null, cat.Times.Where(x => Future(x) && taken.Count(k => k.Time == x) < capacity).ToList()));
        }
        return result;
    }

    /// <summary>Canonicalises dates (yyyy-MM-dd), times (HH:mm) and catalog names so stored data is consistent.</summary>
    private static void Normalize(Dictionary<string, string> dict, List<FieldDef> fields, Catalog cat)
    {
        foreach (var f in fields)
        {
            if (!dict.TryGetValue(f.Key, out var v)) continue;
            switch (f.Type)
            {
                case "date":
                    var dt = TextUtil.ParseDate(v, DateTime.Today);
                    if (dt != null) dict[f.Key] = dt.Value.ToString("yyyy-MM-dd");
                    break;
                case "time":
                    var tm = TextUtil.NormTime(v);
                    if (tm != null) dict[f.Key] = tm;
                    break;
                case "choice" when f.ChoiceFrom == "items":
                    var item = cat.Items.FirstOrDefault(i => i.Name.Equals(v, OIC)) ?? cat.Items.FirstOrDefault(i => ItemMatches(v, i));
                    if (item != null) dict[f.Key] = item.Name;
                    break;
            }
        }
    }

    private static DateTime? ComputeWhen(Dictionary<string, string> dict, List<FieldDef> fields, string? fallbackIso)
    {
        var dateField = fields.FirstOrDefault(f => f.Type == "date");
        var timeField = fields.FirstOrDefault(f => f.Type == "time");
        if (dateField != null && dict.TryGetValue(dateField.Key, out var dv) && TextUtil.ParseDate(dv, DateTime.Today) is { } date)
        {
            var tm = timeField != null && dict.TryGetValue(timeField.Key, out var tv) ? TextUtil.NormTime(tv) : null;
            return tm != null ? date.Date + TimeSpan.Parse(tm) : date.Date;
        }
        if (!string.IsNullOrWhiteSpace(fallbackIso) && DateTime.TryParse(fallbackIso, out var parsed)) return parsed;
        return null;
    }

    // ------------------------------------------------------------------ small helpers
    private async Task<BusinessDomain> DomainFor(TurnContext t)
    {
        // The chat is scoped to one business: the tool's domainId argument is accepted for the LLM's benefit,
        // but we always act on the session's domain so a confused model can never touch another business.
        return await db.BusinessDomains.FindAsync(t.Session.DomainId)
               ?? throw new InvalidOperationException($"Domain {t.Session.DomainId} not found.");
    }

    private static string Canon(List<FieldDef> fields, string key) =>
        fields.FirstOrDefault(f => f.Key.Equals(key, OIC))?.Key ?? key;

    private static string? GetStr(JsonObject a, string key) =>
        a[key] is JsonValue v ? (v.TryGetValue<string>(out var s) ? s : v.ToString()) : null;

    private static JsonObject ToJsonObject(Dictionary<string, string> d)
    {
        var o = new JsonObject();
        foreach (var kv in d) o[kv.Key] = kv.Value;
        return o;
    }

    /// <summary>Accepts either a JSON object or a string containing a JSON object (models do both).</summary>
    public static Dictionary<string, string> ParseDetails(JsonNode? node)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (node is JsonValue v && v.TryGetValue<string>(out var s))
        {
            if (string.IsNullOrWhiteSpace(s)) return result;
            try { node = JsonNode.Parse(s); } catch { return result; }
        }
        if (node is JsonObject o)
        {
            foreach (var kv in o)
            {
                if (kv.Value == null) continue;
                var text = kv.Value is JsonValue jv && jv.TryGetValue<string>(out var str) ? str : kv.Value.ToJsonString();
                if (!string.IsNullOrWhiteSpace(text)) result[kv.Key] = text.Trim();
            }
        }
        return result;
    }
}
