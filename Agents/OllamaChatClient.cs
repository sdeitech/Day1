using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Options;

namespace ClinicFlowerAgent.Agents;

public sealed class OllamaChatClient(HttpClient http, IOptions<OllamaOptions> options)
{
    private readonly OllamaOptions _options = options.Value;

    public async Task<JsonDocument> ChatAsync(object[] messages, object[] tools, CancellationToken ct)
    {
        var url = $"{_options.BaseUrl.TrimEnd('/')}/api/chat";
        var payload = new
        {
            model = _options.Model,
            messages,
            tools,
            stream = false,
            options = new { temperature = _options.Temperature }
        };

        using var response = await http.PostAsJsonAsync(url, payload, ct);
        var body = await response.Content.ReadAsStringAsync(ct);
        if (!response.IsSuccessStatusCode)
            throw new HttpRequestException($"Ollama returned {(int)response.StatusCode}: {body}");
        return JsonDocument.Parse(body);
    }
}
