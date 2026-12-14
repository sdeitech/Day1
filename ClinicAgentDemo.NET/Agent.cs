using System.Globalization;
using System.Text.RegularExpressions;

namespace ClinicAgentDemo;

public class Appointment
{
    public int Id { get; init; }
    public string Patient { get; init; } = "";
    public string Date { get; init; } = "";
    public string Time { get; init; } = "";
    public string Reason { get; init; } = "";
    public string Status { get; set; } = "booked";
}

public class Order
{
    public int Id { get; init; }
    public string Patient { get; init; } = "";
    public string Item { get; init; } = "";
    public int Quantity { get; init; }
    public string Status { get; set; } = "placed";
}

public class ClinicStore
{
    private readonly List<Appointment> _appointments = new();
    private readonly List<Order> _orders = new();
    private int _nextAppointmentId = 1;
    private int _nextOrderId = 1;

    public string BookAppointment(string patient, string date, string time, string reason = "general checkup")
    {
        var appointment = new Appointment { Id = _nextAppointmentId++, Patient = patient, Date = date, Time = time, Reason = reason };
        _appointments.Add(appointment);
        return $"Appointment #{appointment.Id} booked for {patient} on {date} at {time} (reason: {reason}).";
    }

    public string CancelAppointment(int appointmentId)
    {
        var appointment = _appointments.FirstOrDefault(a => a.Id == appointmentId && a.Status != "cancelled");
        if (appointment == null)
            return $"No active appointment found with id #{appointmentId}.";
        appointment.Status = "cancelled";
        return $"Appointment #{appointmentId} has been cancelled.";
    }

    public string ListAppointments(string? patient = null)
    {
        var items = _appointments.Where(a => a.Status != "cancelled");
        if (!string.IsNullOrEmpty(patient))
            items = items.Where(a => a.Patient.Equals(patient, StringComparison.OrdinalIgnoreCase));
        var lines = items.Select(a => $"#{a.Id} - {a.Patient} - {a.Date} {a.Time} - {a.Reason} [{a.Status}]").ToList();
        return lines.Count == 0 ? "No appointments found." : string.Join("\n", lines);
    }

    public string OrderItem(string patient, string item, int quantity = 1)
    {
        var order = new Order { Id = _nextOrderId++, Patient = patient, Item = item, Quantity = quantity };
        _orders.Add(order);
        return $"Order #{order.Id} placed: {quantity} x {item} for {patient}.";
    }

    public string ListOrders(string? patient = null)
    {
        IEnumerable<Order> items = _orders;
        if (!string.IsNullOrEmpty(patient))
            items = items.Where(o => o.Patient.Equals(patient, StringComparison.OrdinalIgnoreCase));
        var lines = items.Select(o => $"#{o.Id} - {o.Patient} - {o.Quantity} x {o.Item} [{o.Status}]").ToList();
        return lines.Count == 0 ? "No orders found." : string.Join("\n", lines);
    }
}

public static class TextExtract
{
    private static readonly Regex DateRe = new(@"\b(\d{4}-\d{2}-\d{2})\b");
    private static readonly Regex TimeRe = new(@"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b", RegexOptions.IgnoreCase);

    public static string ToTitleCase(string text)
    {
        var chars = text.ToCharArray();
        var startOfWord = true;
        for (var i = 0; i < chars.Length; i++)
        {
            if (char.IsLetter(chars[i]))
            {
                chars[i] = startOfWord ? char.ToUpperInvariant(chars[i]) : char.ToLowerInvariant(chars[i]);
                startOfWord = false;
            }
            else
            {
                startOfWord = true;
            }
        }
        return new string(chars);
    }

    public static string? NormalizeTime(string text)
    {
        var match = TimeRe.Match(text);
        if (!match.Success) return null;
        var hour = match.Groups[1].Value;
        var minute = match.Groups[2].Success ? match.Groups[2].Value : "00";
        var ampm = match.Groups[3].Success ? match.Groups[3].Value : null;
        return ampm != null ? $"{hour}:{minute} {ampm.ToUpperInvariant()}" : $"{hour}:{minute}";
    }

    public static string? ExtractDate(string text)
    {
        var match = DateRe.Match(text);
        if (match.Success) return match.Groups[1].Value;
        var low = text.ToLowerInvariant();
        foreach (var word in new[] { "today", "tomorrow" })
            if (low.Contains(word)) return word;
        return null;
    }

    public static string? ExtractTimeNear(string text)
    {
        var match = Regex.Match(text, @"\bat\s+([^,]+)", RegexOptions.IgnoreCase);
        return match.Success ? NormalizeTime(match.Groups[1].Value) : NormalizeTime(text);
    }

    public static string? ExtractPatientFromSentence(string text)
    {
        var match = Regex.Match(text, @"\bfor\s+([A-Za-z]+(?:\s[A-Za-z]+)?)(?=\s+(?:on|at|for)\b|$)", RegexOptions.IgnoreCase);
        return match.Success ? ToTitleCase(match.Groups[1].Value.Trim()) : null;
    }

    public static string? ExtractReason(string text)
    {
        var match = Regex.Match(text, @"\bfor\s+([A-Za-z0-9 ]+?)$", RegexOptions.IgnoreCase);
        if (match.Success && !match.Groups[1].Value.ToLowerInvariant().Contains("appointment"))
            return match.Groups[1].Value.Trim();
        return null;
    }

    public static string CleanSlotAnswer(string text, params string[] leadWords)
    {
        var cleaned = text.Trim();
        foreach (var lead in leadWords)
            cleaned = Regex.Replace(cleaned, $@"^{lead}\s*", "", RegexOptions.IgnoreCase).Trim();
        return cleaned;
    }
}

public class ClinicAgent
{
    private static readonly HashSet<string> AbortWords = new() { "cancel", "stop", "nevermind", "never mind", "abort", "forget it" };

    private static readonly Dictionary<string, Dictionary<string, string>> SlotQuestions = new()
    {
        ["book"] = new()
        {
            ["patient"] = "Sure - who is this appointment for?",
            ["date"] = "What date would you like? (e.g. 2026-12-20)",
            ["time"] = "What time would you like? (e.g. 10:30 am)",
        },
        ["order"] = new()
        {
            ["patient"] = "Who is this order for?",
            ["item"] = "What item would you like to order?",
        },
    };

    private sealed class PendingRequest
    {
        public string Intent { get; init; } = "";
        public Dictionary<string, string?> Slots { get; init; } = new();
        public int Quantity { get; init; } = 1;
        public List<string> Need { get; init; } = new();
    }

    private readonly ClinicStore _store = new();
    private PendingRequest? _pending;

    public string Handle(string message)
    {
        var text = message.Trim();
        var low = text.ToLowerInvariant();

        if (_pending != null)
        {
            if (AbortWords.Contains(low))
            {
                _pending = null;
                return "Okay, I've cancelled that in-progress request.";
            }
            return ContinuePending(text);
        }

        if (low.Contains("help") || low == "hi" || low == "hello")
            return HelpText();

        if (low.Contains("cancel") && low.Contains("appointment"))
        {
            var idMatch = Regex.Match(text, @"#?(\d+)");
            if (idMatch.Success)
                return _store.CancelAppointment(int.Parse(idMatch.Groups[1].Value, CultureInfo.InvariantCulture));
            return "Please tell me the appointment id to cancel, e.g. 'cancel appointment #2'.";
        }

        var isListRequest = low.Contains("list") || low.Contains("show") || low.Contains("view");

        if (isListRequest && low.Contains("appointment"))
            return _store.ListAppointments(TextExtract.ExtractPatientFromSentence(text));

        if (isListRequest && low.Contains("order"))
            return _store.ListOrders(TextExtract.ExtractPatientFromSentence(text));

        if ((low.Contains("book") || low.Contains("schedule") || low.Contains("make"))
            && (low.Contains("appointment") || low.Contains("visit") || low.Contains("checkup")))
            return StartBooking(text);

        if (low.Contains("order"))
            return StartOrdering(text);

        return "Sorry, I didn't understand that. Type 'help' to see example commands.";
    }

    private string StartBooking(string text)
    {
        var slots = new Dictionary<string, string?>
        {
            ["patient"] = TextExtract.ExtractPatientFromSentence(text),
            ["date"] = TextExtract.ExtractDate(text),
            ["time"] = TextExtract.ExtractTimeNear(text),
            ["reason"] = TextExtract.ExtractReason(text) ?? "general checkup",
        };
        var need = new[] { "patient", "date", "time" }.Where(slot => string.IsNullOrEmpty(slots[slot])).ToList();
        if (need.Count > 0)
        {
            _pending = new PendingRequest { Intent = "book", Slots = slots, Need = need };
            return AskNext();
        }
        return _store.BookAppointment(slots["patient"]!, slots["date"]!, slots["time"]!, slots["reason"]!);
    }

    private string StartOrdering(string text)
    {
        var low = text.ToLowerInvariant();
        var quantityMatch = Regex.Match(low, @"\border\s+(\d+)\b");
        var quantity = quantityMatch.Success ? int.Parse(quantityMatch.Groups[1].Value, CultureInfo.InvariantCulture) : 1;

        var patient = TextExtract.ExtractPatientFromSentence(text);

        var itemText = Regex.Replace(text, @"\border\s*\d*\s*", "", RegexOptions.IgnoreCase);
        if (patient != null)
            itemText = Regex.Replace(itemText, @"\s*for\s+" + Regex.Escape(patient), "", RegexOptions.IgnoreCase);
        var item = itemText.Trim();

        var slots = new Dictionary<string, string?>
        {
            ["patient"] = patient,
            ["item"] = item.Length > 0 ? item : null,
        };
        var need = new[] { "patient", "item" }.Where(slot => string.IsNullOrEmpty(slots[slot])).ToList();
        if (need.Count > 0)
        {
            _pending = new PendingRequest { Intent = "order", Slots = slots, Quantity = quantity, Need = need };
            return AskNext();
        }
        return _store.OrderItem(slots["patient"]!, slots["item"]!, quantity);
    }

    private string AskNext() => SlotQuestions[_pending!.Intent][_pending.Need[0]];

    private string ContinuePending(string text)
    {
        var pending = _pending!;
        var slot = pending.Need[0];
        var value = ExtractSlotValue(slot, text);

        if (string.IsNullOrEmpty(value))
            return $"Sorry, I didn't catch that. {SlotQuestions[pending.Intent][slot]}";

        pending.Slots[slot] = value;
        pending.Need.RemoveAt(0);

        if (pending.Need.Count > 0)
            return AskNext();

        _pending = null;
        var slots = pending.Slots;
        if (pending.Intent == "book")
            return _store.BookAppointment(slots["patient"]!, slots["date"]!, slots["time"]!, slots.GetValueOrDefault("reason") ?? "general checkup");
        return _store.OrderItem(slots["patient"]!, slots["item"]!, pending.Quantity);
    }

    private static string? ExtractSlotValue(string slot, string text)
    {
        switch (slot)
        {
            case "patient":
                var name = TextExtract.CleanSlotAnswer(text, "patient name", "name is", "name", "for", "it's", "its");
                return name.Length > 0 ? TextExtract.ToTitleCase(name) : null;
            case "date":
                var date = TextExtract.ExtractDate(text);
                if (date != null) return date;
                return text.Trim().Length > 0 ? text.Trim() : null;
            case "time":
                return TextExtract.NormalizeTime(text);
            case "item":
                var item = TextExtract.CleanSlotAnswer(text, "item is", "item", "it's", "its");
                return item.Length > 0 ? item : null;
            default:
                return text.Trim().Length > 0 ? text.Trim() : null;
        }
    }

    public static string HelpText() =>
        "Clinic Assistant - example commands (it will ask follow-up\n" +
        "questions if you leave out details like the patient name or date):\n" +
        "  book appointment for John on 2026-12-15 at 10:30 for checkup\n" +
        "  book an appointment at 8 pm\n" +
        "  cancel appointment #1\n" +
        "  list appointments for John\n" +
        "  show appointments\n" +
        "  order 2 gloves for John\n" +
        "  order bandage for Mary\n" +
        "  list orders for John\n" +
        "  show orders\n" +
        "  help\n" +
        "  quit / exit";
}
