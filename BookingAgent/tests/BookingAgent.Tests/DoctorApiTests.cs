using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using BookingAgent.Core.Services;
using Microsoft.Extensions.DependencyInjection;

namespace BookingAgent.Tests;

/// <summary>
/// HTTP-level checks of the doctor endpoints: authentication, the doctor-only rule, status codes and error bodies.
/// Each test that changes data uses its own demo doctor, because the factory (and its database) is shared.
/// </summary>
[Collection("api")]
public class DoctorApiTests
{
    private readonly ApiFactory _factory;

    public DoctorApiTests(ApiFactory factory) => _factory = factory;

    private async Task<HttpClient> LoginAsync(string name, int? doctorId = null)
    {
        var client = _factory.CreateClient();
        var res = await client.PostAsJsonAsync("/api/auth/dev-login", new { displayName = name, doctorId });
        res.EnsureSuccessStatusCode();
        var token = (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("token").GetString();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    private static object Hours(params (string Day, string Start, string End)[] h)
        => h.Select(x => new { day = x.Day, start = x.Start, end = x.End }).ToArray();

    private static async Task<JsonElement> Json(HttpResponseMessage res) => await res.Content.ReadFromJsonAsync<JsonElement>();

    /// <summary>The next Monday-Friday that is at least two days away (the API tests run on the real clock).</summary>
    private static DateTime NextWeekdayAt(int hour, int minute)
    {
        var d = DateTime.Today.AddDays(2);
        while (d.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday) d = d.AddDays(1);
        return d.AddHours(hour).AddMinutes(minute);
    }

    // ------------------------------------------------------------------ sign-in

    [Fact]
    public async Task Doctor_sign_in_returns_the_doctor_id_and_the_dev_doctor_list_is_available()
    {
        var res = await _factory.CreateClient().PostAsJsonAsync("/api/auth/dev-login", new { displayName = "Dr Login", doctorId = 1 });
        res.EnsureSuccessStatusCode();
        var body = await Json(res);
        Assert.Equal(1, body.GetProperty("doctorId").GetInt32());
        Assert.Equal("dev-doctor-1", body.GetProperty("userId").GetString());

        var doctors = await Json(await _factory.CreateClient().GetAsync("/api/auth/dev-doctors"));
        Assert.True(doctors.GetArrayLength() >= 4);
        Assert.Equal("Dr. Amina Rahman", doctors.EnumerateArray().First(d => d.GetProperty("id").GetInt32() == 1).GetProperty("name").GetString());
    }

    [Fact]
    public async Task Signing_in_as_an_unknown_doctor_is_a_404_and_a_normal_sign_in_has_no_doctor_id()
    {
        var unknown = await _factory.CreateClient().PostAsJsonAsync("/api/auth/dev-login", new { displayName = "Nobody", doctorId = 987654 });
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
        Assert.Equal("NOT_FOUND", (await Json(unknown)).GetProperty("code").GetString());

        var normal = await _factory.CreateClient().PostAsJsonAsync("/api/auth/dev-login", new { displayName = "Plain Patient" });
        var body = await Json(normal);
        Assert.True(!body.TryGetProperty("doctorId", out var id) || id.ValueKind == JsonValueKind.Null);
    }

    // ------------------------------------------------------------------ who may call

    [Theory]
    [InlineData("GET", "/api/doctor/me")]
    [InlineData("GET", "/api/doctor/schedule")]
    [InlineData("GET", "/api/doctor/appointments")]
    [InlineData("DELETE", "/api/doctor/time-off/1")]
    public async Task Doctor_endpoints_require_a_token(string method, string url)
    {
        var res = await _factory.CreateClient().SendAsync(new HttpRequestMessage(new HttpMethod(method), url));
        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
    }

    [Theory]
    [InlineData("GET", "/api/doctor/me")]
    [InlineData("GET", "/api/doctor/schedule")]
    [InlineData("GET", "/api/doctor/appointments")]
    [InlineData("DELETE", "/api/doctor/time-off/1")]
    public async Task A_patient_gets_403_on_every_doctor_endpoint(string method, string url)
    {
        var patient = await LoginAsync("Pat Patient");
        var res = await patient.SendAsync(new HttpRequestMessage(new HttpMethod(method), url));

        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        Assert.Equal("FORBIDDEN", (await Json(res)).GetProperty("code").GetString());
    }

    [Fact]
    public async Task A_patient_cannot_write_a_schedule_even_with_a_valid_body()
    {
        var patient = await LoginAsync("Pat Writer");
        var res = await patient.PutAsJsonAsync("/api/doctor/schedule",
            new { expectedVersion = 0, slotMinutes = 30, hours = Hours(("Monday", "09:00", "12:00")) });
        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
    }

    [Fact]
    public async Task A_doctor_can_read_their_own_profile()
    {
        var doctor = await LoginAsync("Dr Profile", doctorId: 4);
        var me = await Json(await doctor.GetAsync("/api/doctor/me"));
        Assert.Equal(4, me.GetProperty("doctorId").GetInt32());
        Assert.Equal("Dr. Samir Patel", me.GetProperty("name").GetString());
    }

    // ------------------------------------------------------------------ schedule

    [Fact]
    public async Task Schedule_round_trip_with_version_check()
    {
        var doctor = await LoginAsync("Dr Schedule", doctorId: 3);

        var initial = await Json(await doctor.GetAsync("/api/doctor/schedule"));
        Assert.False(initial.GetProperty("isCustom").GetBoolean());
        Assert.Equal(0, initial.GetProperty("version").GetInt32());

        var saved = await doctor.PutAsJsonAsync("/api/doctor/schedule",
            new { expectedVersion = 0, slotMinutes = 30, hours = Hours(("Monday", "09:00", "12:00"), ("Monday", "14:00", "17:00")) });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        var view = await Json(saved);
        Assert.Equal(1, view.GetProperty("version").GetInt32());
        Assert.True(view.GetProperty("isCustom").GetBoolean());
        Assert.Equal(2, view.GetProperty("hours").GetArrayLength());
        Assert.Equal("Monday", view.GetProperty("hours")[0].GetProperty("day").GetString());

        var stale = await doctor.PutAsJsonAsync("/api/doctor/schedule",
            new { expectedVersion = 0, slotMinutes = 30, hours = Hours(("Friday", "09:00", "10:00")) });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal("SCHEDULE_CHANGED", (await Json(stale)).GetProperty("code").GetString());

        var reread = await Json(await doctor.GetAsync("/api/doctor/schedule"));
        Assert.Equal(1, reread.GetProperty("version").GetInt32());
    }

    [Fact]
    public async Task Invalid_schedule_bodies_are_400_with_a_clear_message()
    {
        var doctor = await LoginAsync("Dr Validation", doctorId: 1);

        var endBeforeStart = await doctor.PutAsJsonAsync("/api/doctor/schedule",
            new { expectedVersion = 0, slotMinutes = 30, hours = Hours(("Monday", "12:00", "09:00")) });
        Assert.Equal(HttpStatusCode.BadRequest, endBeforeStart.StatusCode);
        Assert.Equal("VALIDATION_FAILED", (await Json(endBeforeStart)).GetProperty("code").GetString());

        var badSlot = await doctor.PutAsJsonAsync("/api/doctor/schedule",
            new { expectedVersion = 0, slotMinutes = 7, hours = Hours(("Monday", "09:00", "12:00")) });
        Assert.Equal(HttpStatusCode.BadRequest, badSlot.StatusCode);

        var missingHours = await doctor.PutAsJsonAsync("/api/doctor/schedule", new { expectedVersion = 0, slotMinutes = 30 });
        Assert.Equal(HttpStatusCode.BadRequest, missingHours.StatusCode);

        var unknownDay = await doctor.PutAsJsonAsync("/api/doctor/schedule",
            new { expectedVersion = 0, slotMinutes = 30, hours = Hours(("Funday", "09:00", "12:00")) });
        Assert.Equal(HttpStatusCode.BadRequest, unknownDay.StatusCode);

        var notJson = await doctor.PutAsync("/api/doctor/schedule", new StringContent("{not json", System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, notJson.StatusCode);

        var stillDefault = await Json(await doctor.GetAsync("/api/doctor/schedule"));
        Assert.False(stillDefault.GetProperty("isCustom").GetBoolean());
    }

    [Fact]
    public async Task A_schedule_change_that_strands_a_booking_is_409_and_names_the_booking()
    {
        var start = NextWeekdayAt(9, 0);
        string reference;
        using (var scope = _factory.Services.CreateScope())
            reference = (await scope.ServiceProvider.GetRequiredService<IAppointmentService>()
                .BookAsync("patient-for-conflict-test", 2, start, "checkup", default)).BookingReference;

        var doctor = await LoginAsync("Dr Conflict", doctorId: 2);
        var res = await doctor.PutAsJsonAsync("/api/doctor/schedule",
            new { expectedVersion = 0, slotMinutes = 30, hours = Hours(("Saturday", "10:00", "12:00")) });

        Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
        var problem = await Json(res);
        Assert.Equal("SCHEDULE_HAS_BOOKINGS", problem.GetProperty("code").GetString());
        var affected = problem.GetProperty("affectedAppointments");
        Assert.Contains(affected.EnumerateArray(), a => a.GetProperty("reference").GetString() == reference);

        // The doctor can see the booking in their own list, with no patient identity in it.
        var list = await doctor.GetStringAsync("/api/doctor/appointments");
        Assert.Contains(reference, list);
        Assert.DoesNotContain("patient-for-conflict-test", list);
    }

    // ------------------------------------------------------------------ time off

    [Fact]
    public async Task Time_off_lifecycle_and_ownership()
    {
        var owner = await LoginAsync("Dr Off Owner", doctorId: 4);
        var other = await LoginAsync("Dr Off Other", doctorId: 3);
        var from = DateTime.Today.AddDays(30);
        var body = new { startDate = from.ToString("yyyy-MM-dd"), endDate = from.AddDays(2).ToString("yyyy-MM-dd"), note = "Holiday" };

        var created = await owner.PostAsJsonAsync("/api/doctor/time-off", body);
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var id = (await Json(created)).GetProperty("id").GetInt32();

        var overlap = await owner.PostAsJsonAsync("/api/doctor/time-off", body);
        Assert.Equal(HttpStatusCode.Conflict, overlap.StatusCode);
        Assert.Equal("TIME_OFF_OVERLAP", (await Json(overlap)).GetProperty("code").GetString());

        // Another doctor cannot remove it: to them it does not exist.
        Assert.Equal(HttpStatusCode.NotFound, (await other.DeleteAsync($"/api/doctor/time-off/{id}")).StatusCode);

        var shown = await Json(await owner.GetAsync("/api/doctor/schedule"));
        Assert.Contains(shown.GetProperty("timeOff").EnumerateArray(), t => t.GetProperty("id").GetInt32() == id);

        Assert.Equal(HttpStatusCode.NoContent, (await owner.DeleteAsync($"/api/doctor/time-off/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await owner.DeleteAsync($"/api/doctor/time-off/{id}")).StatusCode);
    }

    [Fact]
    public async Task Invalid_time_off_is_rejected()
    {
        var doctor = await LoginAsync("Dr Off Invalid", doctorId: 1);
        var yesterday = DateTime.Today.AddDays(-1).ToString("yyyy-MM-dd");
        var res = await doctor.PostAsJsonAsync("/api/doctor/time-off", new { startDate = yesterday, endDate = yesterday });
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        Assert.Equal("VALIDATION_FAILED", (await Json(res)).GetProperty("code").GetString());

        var longNote = await doctor.PostAsJsonAsync("/api/doctor/time-off",
            new { startDate = DateTime.Today.AddDays(5).ToString("yyyy-MM-dd"), endDate = DateTime.Today.AddDays(5).ToString("yyyy-MM-dd"), note = new string('x', 500) });
        Assert.Equal(HttpStatusCode.BadRequest, longNote.StatusCode);
    }
}
