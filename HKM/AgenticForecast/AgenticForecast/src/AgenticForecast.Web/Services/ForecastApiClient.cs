using System.Net.Http.Json;
using System.Runtime.CompilerServices;
using System.Text.Json;
using AgenticForecast.Web.Models;

namespace AgenticForecast.Web.Services;

/// <summary>Thin typed client for AgenticForecast.Api.</summary>
public sealed class ForecastApiClient(HttpClient http)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    // ------------------------------------------------------------ agent

    public Task<List<AgentInfo>> GetAgentsAsync(CancellationToken ct = default) =>
        GetAsync<List<AgentInfo>>("api/agent/agents", ct);

    /// <summary>Runs the delegation loop and yields each step as the API streams it.</summary>
    public async IAsyncEnumerable<StreamEvent> RunAgentStreamAsync(AgentRunRequest request,
        [EnumeratorCancellation] CancellationToken ct = default)
    {
        using var message = new HttpRequestMessage(HttpMethod.Post, "api/agent/run/stream")
        {
            Content = JsonContent.Create(request, options: Json)
        };
        using var response = await http.SendAsync(message, HttpCompletionOption.ResponseHeadersRead, ct);
        if (!response.IsSuccessStatusCode)
        {
            var body = await response.Content.ReadAsStringAsync(ct);
            yield return new StreamEvent { Type = "error", Message = $"API returned {(int)response.StatusCode}: {body}" };
            yield break;
        }

        await using var stream = await response.Content.ReadAsStreamAsync(ct);
        using var reader = new StreamReader(stream);
        while (await reader.ReadLineAsync(ct) is { } line)
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            var evt = JsonSerializer.Deserialize<StreamEvent>(line, Json);
            if (evt is not null) yield return evt;
        }
    }

    // ------------------------------------------------------------ HSS

    public Task<HssQuality> GetHssQualityAsync(CancellationToken ct = default) => GetAsync<HssQuality>("api/hss/quality", ct);
    public Task<HssEvaluation> GetHssEvaluationAsync(CancellationToken ct = default) => GetAsync<HssEvaluation>("api/hss/evaluate", ct);
    public Task<List<string>> GetPatientIdsAsync(CancellationToken ct = default) => GetAsync<List<string>>("api/hss/patients", ct);

    public Task<HssFlags> GetHssFlagsAsync(DateOnly? date, CancellationToken ct = default) =>
        GetAsync<HssFlags>($"api/hss/flags{Query(("date", Fmt(date)))}", ct);

    public Task<PatientFeatures> GetPatientFeaturesAsync(string patientId, DateOnly? date, CancellationToken ct = default) =>
        GetAsync<PatientFeatures>($"api/hss/patients/{Uri.EscapeDataString(patientId)}/features{Query(("date", Fmt(date)))}", ct);

    // ------------------------------------------------------------ ESS

    public Task<EssQuality> GetEssQualityAsync(CancellationToken ct = default) => GetAsync<EssQuality>("api/ess/quality", ct);
    public Task<List<string>> GetFlowersAsync(CancellationToken ct = default) => GetAsync<List<string>>("api/ess/flowers", ct);

    public Task<EssEvaluation> GetEssEvaluationAsync(string? flower = null, CancellationToken ct = default) =>
        GetAsync<EssEvaluation>($"api/ess/evaluate{Query(("flower", flower))}", ct);

    public Task<EssForecast> GetEssForecastAsync(DateOnly? date, bool promotion = false, CancellationToken ct = default) =>
        GetAsync<EssForecast>($"api/ess/forecast{Query(("date", Fmt(date)), ("promotion", promotion ? "true" : null))}", ct);

    public Task<SalesHistory> GetSalesHistoryAsync(string flower, DateOnly? to, int days, CancellationToken ct = default) =>
        GetAsync<SalesHistory>($"api/ess/flowers/{Uri.EscapeDataString(flower)}/history{Query(("to", Fmt(to)), ("days", days.ToString()))}", ct);

    // ------------------------------------------------------------ helpers

    private async Task<T> GetAsync<T>(string url, CancellationToken ct)
    {
        using var response = await http.GetAsync(url, ct);
        if (!response.IsSuccessStatusCode)
        {
            var body = await response.Content.ReadAsStringAsync(ct);
            throw new ApiException($"{url} returned {(int)response.StatusCode}. {Shorten(body)}");
        }
        return await response.Content.ReadFromJsonAsync<T>(Json, ct)
               ?? throw new ApiException($"{url} returned an empty response.");
    }

    private static string? Fmt(DateOnly? d) => d?.ToString("yyyy-MM-dd");

    private static string Query(params (string key, string? value)[] pairs)
    {
        var parts = pairs.Where(p => !string.IsNullOrWhiteSpace(p.value))
            .Select(p => $"{p.key}={Uri.EscapeDataString(p.value!)}").ToList();
        return parts.Count == 0 ? "" : "?" + string.Join("&", parts);
    }

    private static string Shorten(string s) => s.Length <= 300 ? s : s[..300] + "...";
}

public sealed class ApiException(string message) : Exception(message);
