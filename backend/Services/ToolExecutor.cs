using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Backend.Data;
using Backend.Models;
using Microsoft.EntityFrameworkCore;

namespace Backend.Services;

public record ToolDef(string Name, string Description, string SchemaJson);

public static class ToolDefinitions
{
    public static readonly ToolDef[] All =
    {
        new("GetDomainCatalogOrSlots",
            "Check availability. For a clinic returns free appointment slots (filter by a date yyyy-MM-dd, or by a doctor/department name). For a florist returns catalog items and prices (filter by category or name; empty = everything).",
            """{"type":"object","properties":{"domainId":{"type":"integer"},"dateOrCategory":{"type":"string","description":"yyyy-MM-dd date, department/doctor, or catalog category. May be empty."}},"required":["domainId"]}"""),
        new("ValidateBookingDetails",
            "Record the booking fields extracted so far and check whether all required fields for the domain are collected. Call this every time the user provides new details. Returns the list of still-missing fields.",
            """{"type":"object","properties":{"domainId":{"type":"integer"},"extractedFieldsJson":{"type":"object","description":"Object mapping required field keys to the values extracted so far, e.g. {\"PatientName\":\"Ann\",\"PreferredDate\":\"2026-12-20\"}"}},"required":["domainId","extractedFieldsJson"]}"""),
        new("CreateBooking",
            "Save a CONFIRMED booking and get its reference (e.g. BK-1042). Only call after the user has explicitly confirmed the final summary.",
            """{"type":"object","properties":{"domainId":{"type":"integer"},"customerName":{"type":"string"},"scheduledDateTime":{"type":"string","description":"ISO 8601, e.g. 2026-12-12T10:00:00"},"detailsJson":{"type":"object","description":"Object with all required fields, e.g. {\"PatientName\":\"Ann\",\"DoctorOrDepartment\":\"Dentistry\"}"}},"required":["domainId","customerName","scheduledDateTime","detailsJson"]}"""),
        new("CancelOrModifyBooking",
            "Cancel an existing booking, or modify fields of it (e.g. new date/time or address).",
            """{"type":"object","properties":{"bookingReference":{"type":"string","description":"e.g. BK-1042"},"action":{"type":"string","enum":["cancel","modify"]},"updatedDetailsJson":{"type":"object","description":"Object with the changed fields (for modify). Use required field keys, e.g. {\"PreferredDate\":\"2026-12-22\"}."}},"required":["bookingReference","action"]}"""),
    };
}

/// <summary>Implements the C# functions exposed to the LLM (and used by the mock LLM).</summary>
public class ToolExecutor(AppDbContext db)
{
    static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase, WriteIndented = false };

    public async Task<string> ExecuteAsync(string name, string argsJson, ToolContext ctx)
    {
        string result;
        try
        {
            var args = JsonNode.Parse(string.IsNullOrWhiteSpace(argsJson) ? "{}" : argsJson) as JsonObject ?? new JsonObject();
            result = name switch
            {
                "GetDomainCatalogOrSlots" => await GetDomainCatalogOrSlots(Int(args, "domainId"), Str(args, "dateOrCategory")),
                "ValidateBookingDetails" => await ValidateBookingDetails(Int(args, "domainId"), Str(args, "extractedFieldsJson"), ctx),
                "CreateBooking" => await CreateBooking(Int(args, "domainId"), Str(args, "customerName"), Str(args, "scheduledDateTime"), Str(args, "detailsJson"), ctx),
                "CancelOrModifyBooking" => await CancelOrModifyBooking(Str(args, "bookingReference"), Str(args, "action"), Str(args, "updatedDetailsJson"), ctx),
                _ => Err($"Unknown tool '{name}'.")
            };
        }
        catch (Exception ex)
        {
            result = Err($"Tool failed: {ex.Message}");
        }
        ctx.Traces.Add(new ToolCallTrace(name, argsJson, result));
        return result;
    }

    // ------------------------------------------------------------------ tools

    public async Task<string> GetDomainCatalogOrSlots(int domainId, string? dateOrCategory)
    {
        var domain = await db.BusinessDomains.FindAsync(domainId);
        if (domain is null) return Err("Unknown domainId.");
        var q = (dateOrCategory ?? "").Trim();

        if (domain.Category.Equals("Clinic", StringComparison.OrdinalIgnoreCase))
        {
            var now = DateTime.Now;
            var slots = db.AppointmentSlots.Where(s => s.DomainId == domainId && !s.IsBooked && s.Start > now);
            if (TextParsing.ParseDate(q) is DateOnly d)
            {
                var from = d.ToDateTime(TimeOnly.MinValue);
                slots = slots.Where(s => s.Start >= from && s.Start < from.AddDays(1));
            }
            else if (q.Length > 0)
            {
                var ql = q.ToLowerInvariant();
                slots = slots.Where(s => s.Department.ToLower().Contains(ql) || s.Doctor.ToLower().Contains(ql));
            }
            var list = await slots.OrderBy(s => s.Start).Take(60).ToListAsync();
            return JsonSerializer.Serialize(new
            {
                type = "slots",
                filter = q,
                doctors = Doctors(),
                availableSlots = list.Select(s => new { doctor = s.Doctor, department = s.Department, date = s.Start.ToString("yyyy-MM-dd"), time = s.Start.ToString("HH:mm") }),
                note = list.Count == 0 ? "No free slots match; suggest another date or department." : null
            }, Json);
        }

        var items = db.CatalogItems.Where(i => i.DomainId == domainId);
        if (q.Length > 0)
        {
            var ql = q.ToLower();
            items = items.Where(i => i.Category.ToLower().Contains(ql) || i.Name.ToLower().Contains(ql));
        }
        var cat = await items.OrderBy(i => i.Id).ToListAsync();
        return JsonSerializer.Serialize(new
        {
            type = "catalog",
            filter = q,
            items = cat.Select(i => new { name = i.Name, category = i.Category, price = i.Price, description = i.Description })
        }, Json);

        object Doctors() => new[]
        {
            new { doctor = "Dr. Sarah Lee", department = "General Medicine" },
            new { doctor = "Dr. Raj Patel", department = "Cardiology" },
            new { doctor = "Dr. Emily Chen", department = "Dentistry" },
        };
    }

    public async Task<string> ValidateBookingDetails(int domainId, string? extractedFieldsJson, ToolContext ctx)
    {
        var domain = await db.BusinessDomains.FindAsync(domainId);
        if (domain is null) return Err("Unknown domainId.");
        var required = RequiredFields(domain);

        if (!string.IsNullOrWhiteSpace(extractedFieldsJson))
        {
            JsonObject? extracted;
            try { extracted = JsonNode.Parse(extractedFieldsJson) as JsonObject; }
            catch { return Err("extractedFieldsJson is not valid JSON."); }
            foreach (var (k, v) in extracted ?? new JsonObject())
            {
                var val = v?.ToString()?.Trim();
                if (string.IsNullOrEmpty(val)) continue;
                var key = required.FirstOrDefault(r => r.Key.Equals(k, StringComparison.OrdinalIgnoreCase))?.Key ?? k;
                ctx.State.Fields[key] = val;
            }
        }

        var missing = required.Where(r => !ctx.State.Fields.ContainsKey(r.Key)).ToList();
        return JsonSerializer.Serialize(new
        {
            allRequiredFieldsCollected = missing.Count == 0,
            collected = ctx.State.Fields,
            missing = missing.Select(m => new { key = m.Key, label = m.Label, description = m.Description })
        }, Json);
    }

    public async Task<string> CreateBooking(int domainId, string customerName, string scheduledDateTime, string? detailsJson, ToolContext ctx)
    {
        var domain = await db.BusinessDomains.FindAsync(domainId);
        if (domain is null) return Err("Unknown domainId.");

        // merge session fields with the details the model passed
        var details = new JsonObject();
        foreach (var (k, v) in ctx.State.Fields) details[k] = v;
        if (!string.IsNullOrWhiteSpace(detailsJson))
        {
            try
            {
                foreach (var (k, v) in JsonNode.Parse(detailsJson) as JsonObject ?? new JsonObject())
                    if (!string.IsNullOrWhiteSpace(v?.ToString())) details[k] = v!.ToString();
            }
            catch { return Err("detailsJson is not valid JSON."); }
        }

        var required = RequiredFields(domain);
        var missing = required.Where(r => string.IsNullOrWhiteSpace(details[r.Key]?.ToString())).Select(r => r.Key).ToList();
        if (missing.Count > 0)
            return Err($"Cannot create booking, missing required fields: {string.Join(", ", missing)}.");

        if (!DateTime.TryParse(scheduledDateTime, CultureInfo.InvariantCulture, DateTimeStyles.None, out var when))
        {
            var computed = ComputeScheduled(domain, details);
            if (computed is null) return Err("scheduledDateTime is not a valid ISO date-time.");
            when = computed.Value;
        }
        if (when < DateTime.Now.AddMinutes(-1)) return Err("scheduledDateTime is in the past.");

        AppointmentSlot? slot = null;
        if (IsClinic(domain))
        {
            slot = await FindFreeSlot(domainId, when, details["DoctorOrDepartment"]?.ToString());
            if (slot is null)
                return Err("That slot is not available (already booked or outside opening hours). Call GetDomainCatalogOrSlots for alternatives.");
            slot.IsBooked = true;
        }

        var booking = new Booking
        {
            Reference = "TMP-" + Guid.NewGuid().ToString("N"),
            DomainId = domainId,
            CustomerName = string.IsNullOrWhiteSpace(customerName)
                ? (details["PatientName"] ?? details["CustomerName"])?.ToString() ?? "Guest" : customerName,
            ScheduledDateTime = when,
            DetailsJson = details.ToJsonString(),
            Status = "Confirmed",
        };
        db.Bookings.Add(booking);
        await db.SaveChangesAsync();
        booking.Reference = $"BK-{1000 + booking.Id}";
        await db.SaveChangesAsync();
        booking.Domain = domain;

        ctx.ChangedBooking = booking;
        ctx.State.BookingDone = true;
        ctx.State.AwaitingConfirm = false;
        return JsonSerializer.Serialize(new { success = true, bookingReference = booking.Reference, status = booking.Status, scheduledDateTime = booking.ScheduledDateTime.ToString("s"), customerName = booking.CustomerName }, Json);
    }

    public async Task<string> CancelOrModifyBooking(string reference, string action, string? updatedDetailsJson, ToolContext ctx)
    {
        reference = (reference ?? "").Trim().ToUpperInvariant();
        var booking = await db.Bookings.Include(b => b.Domain).FirstOrDefaultAsync(b => b.Reference == reference);
        if (booking is null) return Err($"No booking found with reference '{reference}'.");
        if (booking.Status == "Cancelled") return Err("That booking is already cancelled.");
        var domain = booking.Domain!;

        var details = JsonNode.Parse(booking.DetailsJson) as JsonObject ?? new JsonObject();

        if (string.Equals(action, "cancel", StringComparison.OrdinalIgnoreCase))
        {
            if (IsClinic(domain))
            {
                var slot = await FindBookedSlot(booking.DomainId, booking.ScheduledDateTime, details["DoctorOrDepartment"]?.ToString());
                if (slot != null) slot.IsBooked = false;
            }
            booking.Status = "Cancelled";
            booking.UpdatedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            ctx.ChangedBooking = booking;
            return JsonSerializer.Serialize(new { success = true, bookingReference = reference, status = "Cancelled" }, Json);
        }

        if (!string.Equals(action, "modify", StringComparison.OrdinalIgnoreCase))
            return Err("action must be 'cancel' or 'modify'.");

        JsonObject? updates;
        try { updates = JsonNode.Parse(string.IsNullOrWhiteSpace(updatedDetailsJson) ? "{}" : updatedDetailsJson) as JsonObject; }
        catch { return Err("updatedDetailsJson is not valid JSON."); }
        if (updates is null || updates.Count == 0) return Err("No updated details supplied.");

        var newDetails = JsonNode.Parse(details.ToJsonString())!.AsObject();
        foreach (var (k, v) in updates)
            if (!string.IsNullOrWhiteSpace(v?.ToString())) newDetails[k] = v!.ToString();

        var newWhen = ComputeScheduled(domain, newDetails) ?? booking.ScheduledDateTime;
        if (newWhen < DateTime.Now.AddMinutes(-1)) return Err("The new date/time is in the past.");

        if (IsClinic(domain) && (newWhen != booking.ScheduledDateTime ||
            newDetails["DoctorOrDepartment"]?.ToString() != details["DoctorOrDepartment"]?.ToString()))
        {
            var target = await FindFreeSlot(booking.DomainId, newWhen, newDetails["DoctorOrDepartment"]?.ToString());
            if (target is null) return Err("The requested new slot is not available. Call GetDomainCatalogOrSlots for alternatives.");
            var old = await FindBookedSlot(booking.DomainId, booking.ScheduledDateTime, details["DoctorOrDepartment"]?.ToString());
            if (old != null) old.IsBooked = false;
            target.IsBooked = true;
        }

        booking.DetailsJson = newDetails.ToJsonString();
        booking.ScheduledDateTime = newWhen;
        booking.Status = "Modified";
        booking.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync();
        ctx.ChangedBooking = booking;
        return JsonSerializer.Serialize(new { success = true, bookingReference = reference, status = "Modified", scheduledDateTime = newWhen.ToString("s"), details = newDetails }, Json);
    }

    // ---------------------------------------------------------------- helpers

    public static List<RequiredField> RequiredFields(BusinessDomain d)
    {
        try
        {
            return JsonSerializer.Deserialize<List<RequiredField>>(d.RequiredFieldsJson,
                new JsonSerializerOptions { PropertyNameCaseInsensitive = true }) ?? new();
        }
        catch { return new(); }
    }

    static bool IsClinic(BusinessDomain d) => d.Category.Equals("Clinic", StringComparison.OrdinalIgnoreCase);

    static DateTime? ComputeScheduled(BusinessDomain d, JsonObject details)
    {
        if (IsClinic(d))
        {
            var date = TextParsing.ParseDate(details["PreferredDate"]?.ToString() ?? "");
            var time = TextParsing.ParseTime(details["PreferredTime"]?.ToString() ?? "");
            if (date is null || time is null) return null;
            return date.Value.ToDateTime(time.Value);
        }
        var dd = TextParsing.ParseDate(details["DeliveryDate"]?.ToString() ?? "");
        return dd?.ToDateTime(new TimeOnly(10, 0));
    }

    async Task<AppointmentSlot?> FindFreeSlot(int domainId, DateTime when, string? provider)
    {
        var candidates = await db.AppointmentSlots.Where(s => s.DomainId == domainId && s.Start == when && !s.IsBooked).ToListAsync();
        return candidates.FirstOrDefault(s => Matches(s, provider));
    }

    async Task<AppointmentSlot?> FindBookedSlot(int domainId, DateTime when, string? provider)
    {
        var candidates = await db.AppointmentSlots.Where(s => s.DomainId == domainId && s.Start == when && s.IsBooked).ToListAsync();
        return candidates.FirstOrDefault(s => Matches(s, provider));
    }

    static bool Matches(AppointmentSlot s, string? provider)
    {
        if (string.IsNullOrWhiteSpace(provider)) return true;
        var p = provider.Trim().ToLowerInvariant();
        return s.Doctor.ToLowerInvariant().Contains(p) || s.Department.ToLowerInvariant().Contains(p)
            || p.Contains(s.Department.ToLowerInvariant()) || p.Contains(s.Doctor.ToLowerInvariant());
    }

    static string Err(string msg) => JsonSerializer.Serialize(new { success = false, error = msg }, Json);

    static int Int(JsonObject o, string k) => int.TryParse(o[k]?.ToString(), out var i) ? i : 0;
    static string Str(JsonObject o, string k)
    {
        var n = o[k];
        if (n is null) return "";
        // models sometimes pass an object where a JSON string is expected
        return n is JsonValue v && v.TryGetValue<string>(out var s) ? s : n.ToJsonString();
    }
}
