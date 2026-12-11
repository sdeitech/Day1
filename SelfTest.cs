using System.Text.Json;

namespace AppointmentAgent;

/// <summary>
/// Offline checks of the booking logic (no Claude API calls). Run: dotnet run -- --selftest
/// Uses a fixed test config and a temporary data folder, so your real bookings are untouched.
/// </summary>
public static class SelfTest
{
    private static int _passed, _failed;

    public static int Run(BookingConfig _)
    {
        var config = new BookingConfig { BusinessName = "Test Clinic", Location = "Room 1", OwnerEmail = "owner@example.com" };
        var dir = Path.Combine(Path.GetTempPath(), "appointment-agent-selftest-" + Guid.NewGuid().ToString("N"));
        var monday = new DateOnly(2026, 12, 14);
        var clock = monday.ToDateTime(new TimeOnly(8, 0));

        try
        {
            var svc = new BookingService(config, dir, () => clock);

            var (slots, _) = svc.GetAvailableSlots(monday, 30);
            Check("Monday has 16 half-hour slots 09:00-16:30", slots.Count == 16 && slots[0].Hour == 9 && slots[^1] == monday.ToDateTime(new TimeOnly(16, 30)));

            var (_, sundayReason) = svc.GetAvailableSlots(monday.AddDays(6), 30);
            Check("Sunday is closed", sundayReason?.Contains("Closed") == true);

            var (appt, err) = svc.Book("Jane Doe", "jane@example.com", "+1 555 123 4567", "consultation",
                monday.ToDateTime(new TimeOnly(10, 0)), null, "First visit");
            Check("Booking 10:00 succeeds", appt is not null && err is null, err);
            var icsPath = Path.Combine(dir, "invites", $"{appt?.Id}.ics");
            var ics = File.Exists(icsPath) ? File.ReadAllText(icsPath) : "";
            Check("Invite .ics written", ics.Contains("BEGIN:VEVENT") && ics.Contains("STATUS:CONFIRMED") && ics.Contains("\r\n"));
            Check("Service name normalized", appt?.Service == "Consultation");

            var (_, overlapErr) = svc.Book("Bob", "bob@example.com", "", "Extended session", monday.ToDateTime(new TimeOnly(9, 30)), null, "");
            Check("Overlapping booking is rejected", overlapErr?.Contains("overlaps") == true, overlapErr);

            var (slots60, _) = svc.GetAvailableSlots(monday, 60);
            Check("60-min slots skip 09:30 and 10:00", slots60.Count == 13 && !slots60.Any(s => s.Hour == 10 && s.Minute == 0) && !slots60.Any(s => s.Hour == 9 && s.Minute == 30));

            var (_, noContactErr) = svc.Book("No Contact", "", "", "Consultation", monday.ToDateTime(new TimeOnly(14, 0)), null, "");
            Check("Booking needs email or phone", noContactErr?.Contains("email or phone") == true);

            var (_, unknownErr) = svc.Book("Al", "al@example.com", "", "Haircut", monday.ToDateTime(new TimeOnly(14, 0)), null, "");
            Check("Unknown service is rejected", unknownErr?.Contains("Unknown service") == true);

            var (_, hoursErr) = svc.Book("Al", "al@example.com", "", "Extended session", monday.ToDateTime(new TimeOnly(16, 30)), null, "");
            Check("Booking past closing time is rejected", hoursErr?.Contains("Outside working hours") == true, hoursErr);

            var (_, farErr) = svc.Book("Al", "al@example.com", "", "Consultation", monday.AddDays(120).ToDateTime(new TimeOnly(10, 0)), null, "");
            Check("Booking too far ahead is rejected", farErr?.Contains("days ahead") == true, farErr);

            var lateSvc = new BookingService(config, dir, () => monday.ToDateTime(new TimeOnly(8, 30)));
            var (_, noticeErr) = lateSvc.Book("Al", "al@example.com", "", "Consultation", monday.ToDateTime(new TimeOnly(9, 0)), null, "");
            Check("Short-notice booking is rejected", noticeErr?.Contains("notice") == true, noticeErr);

            Check("Find by name", svc.Find("jane", null).Count == 1);
            Check("Find by phone digits", svc.Find("5551234567", null).Count == 1);
            Check("Find by date", svc.Find(null, monday).Count == 1 && svc.Find(null, monday.AddDays(1)).Count == 0);

            var (moved, moveErr) = svc.Reschedule(appt!.Id, monday.ToDateTime(new TimeOnly(11, 0)));
            Check("Reschedule to 11:00 succeeds", moved?.Start.Hour == 11 && moved.Sequence == 1, moveErr);
            Check("Reschedule frees the old slot", svc.GetAvailableSlots(monday, 30).Slots.Any(s => s.Hour == 10 && s.Minute == 0));

            var reloaded = new BookingService(config, dir, () => clock);
            Check("Bookings persist to disk", reloaded.GetById(appt.Id)?.Start.Hour == 11);

            var (cancelled, cancelErr) = svc.Cancel(appt.Id);
            Check("Cancel succeeds", cancelled?.Status == "cancelled", cancelErr);
            Check("Cancel writes METHOD:CANCEL invite", File.ReadAllText(icsPath).Contains("METHOD:CANCEL"));
            Check("Cancelled booking hidden from search", svc.Find("jane", null).Count == 0);
            Check("Cancelling twice is rejected", svc.Cancel(appt.Id).Error is not null);

            // Tool layer, with JSON inputs as Claude would send them.
            var tools = new BookingTools(svc);
            var (availJson, availIsError) = tools.Execute("check_availability", Input(new { date = "2026-12-15", service = "Extended session" }));
            Check("Tool check_availability returns times", !availIsError && availJson.Contains("\"09:00\"") && availJson.Contains("\"duration_minutes\":60"), availJson);

            var (badJson, badIsError) = tools.Execute("book_appointment", Input(new { client_name = "X", client_email = "x@example.com", service = "Consultation", start = "next tuesday 3pm" }));
            Check("Tool rejects a malformed time", badIsError && badJson.Contains("YYYY-MM-DDTHH:mm"), badJson);

            var (bookJson, bookIsError) = tools.Execute("book_appointment", Input(new { client_name = "Sam Lee", client_phone = "555-0000", service = "Consultation", start = "2026-12-15T13:30" }));
            Check("Tool book_appointment books", !bookIsError && bookJson.Contains("\"booked\":true"), bookJson);

            var (_, missingIsError) = tools.Execute("cancel_appointment", Input(new { }));
            Check("Tool reports a missing field", missingIsError);

            // Client says "no" at the confirmation prompt: nothing is saved.
            var asked = new List<string>();
            var decliningTools = new BookingTools(svc, summary => { asked.Add(summary); return false; });
            var before = svc.Find(null, new DateOnly(2026, 12, 16)).Count;
            var (declineJson, declineIsError) = decliningTools.Execute("book_appointment",
                Input(new { client_name = "Kim", client_email = "kim@example.com", service = "Consultation", start = "2026-12-16T11:00" }));
            Check("Declined booking is not saved", !declineIsError && declineJson.Contains("\"booked\":false")
                  && svc.Find(null, new DateOnly(2026, 12, 16)).Count == before && asked.Count == 1, declineJson);

            var (_, badSlotIsError) = decliningTools.Execute("book_appointment",
                Input(new { client_name = "Kim", client_email = "kim@example.com", service = "Consultation", start = "2026-12-20T11:00" }));
            Check("Invalid booking fails before asking to confirm", badSlotIsError && asked.Count == 1);
        }
        catch (Exception ex)
        {
            _failed++;
            Console.WriteLine($"CRASH  {ex}");
        }
        finally
        {
            try { Directory.Delete(dir, recursive: true); } catch { /* temp folder; ignore */ }
        }

        Console.WriteLine($"\n{_passed} passed, {_failed} failed");
        return _failed == 0 ? 0 : 1;
    }

    private static IReadOnlyDictionary<string, JsonElement> Input(object value) =>
        JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(JsonSerializer.Serialize(value))!;

    private static void Check(string name, bool ok, string? detail = null)
    {
        if (ok) { _passed++; Console.WriteLine($"PASS   {name}"); }
        else { _failed++; Console.WriteLine($"FAIL   {name}{(detail is null ? "" : $"  ({detail})")}"); }
    }
}
