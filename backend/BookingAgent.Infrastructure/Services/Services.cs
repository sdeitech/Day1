using System.IdentityModel.Tokens.Jwt;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using BookingAgent.Application.Abstractions;
using BookingAgent.Domain.Entities;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;

namespace BookingAgent.Infrastructure.Services;

public sealed class JwtOptions
{
    public const string Section = "Jwt";
    public string Issuer { get; set; } = "bookingagent";
    public string Audience { get; set; } = "bookingagent-clients";
    /// <summary>Must be supplied via environment / secret store; at least 32 characters.</summary>
    public string SigningKey { get; set; } = string.Empty;
    public int ExpiryMinutes { get; set; } = 60;
}

public class JwtTokenService : ITokenService
{
    private readonly JwtOptions _o;
    public JwtTokenService(IOptions<JwtOptions> o) => _o = o.Value;

    public (string Token, DateTime ExpiresAtUtc) Create(AppUser user)
    {
        var expires = DateTime.UtcNow.AddMinutes(_o.ExpiryMinutes);
        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, user.Id.ToString()),
            new(JwtRegisteredClaimNames.Email, user.Email),
            new(ClaimTypes.Role, user.Role.ToString()),
            new("tz", user.TimeZoneId),
            new(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString("N")),
        };
        var creds = new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(_o.SigningKey)), SecurityAlgorithms.HmacSha256);
        var jwt = new JwtSecurityToken(_o.Issuer, _o.Audience, claims, DateTime.UtcNow.AddSeconds(-5), expires, creds);
        return (new JwtSecurityTokenHandler().WriteToken(jwt), expires);
    }
}

public sealed class PaymentOptions { public const string Section = "Payments"; public bool SimulateFailure { get; set; } }

/// <summary>
/// Development stand-in. Replace with a real PSP adapter (Stripe/Adyen...) behind IPaymentGateway before taking real money.
/// </summary>
public class SimulatedPaymentGateway : IPaymentGateway
{
    private readonly PaymentOptions _o;
    private readonly ILogger<SimulatedPaymentGateway> _log;
    public SimulatedPaymentGateway(IOptions<PaymentOptions> o, ILogger<SimulatedPaymentGateway> log) { _o = o.Value; _log = log; }

    public Task<PaymentResult> AuthorizeAsync(Guid userId, decimal amount, string currency, string idempotencyKey, CancellationToken ct)
    {
        if (_o.SimulateFailure || amount > 5000)
            return Task.FromResult(new PaymentResult(false, null, "The payment was declined. Please use a different payment method."));
        _log.LogInformation("Simulated payment authorized for {Amount} {Currency}", amount, currency);
        return Task.FromResult(new PaymentResult(true, "SIM-" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(idempotencyKey)))[..16], null));
    }

    public Task<PaymentResult> RefundAsync(string paymentReference, decimal amount, CancellationToken ct) =>
        Task.FromResult(new PaymentResult(true, "REF-" + paymentReference, null));
}

public sealed class AgentOptions
{
    public const string Section = "Agent";
    public string BaseUrl { get; set; } = "http://localhost:4000";
    /// <summary>Shared secret between API and agent service (service-to-service authentication).</summary>
    public string ApiKey { get; set; } = string.Empty;
    public int TimeoutSeconds { get; set; } = 60;
}

public class AgentHttpClient : IAgentClient
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly HttpClient _http;
    private readonly ILogger<AgentHttpClient> _log;

    public AgentHttpClient(HttpClient http, ILogger<AgentHttpClient> log) { _http = http; _log = log; }

    public async Task<AgentChatResponse> ChatAsync(AgentChatRequest request, CancellationToken ct)
    {
        try
        {
            using var res = await _http.PostAsJsonAsync("/v1/chat", request, Json, ct);
            if (!res.IsSuccessStatusCode)
            {
                _log.LogWarning("Agent service returned {Status}", (int)res.StatusCode);
                return Degraded();
            }
            var body = await res.Content.ReadFromJsonAsync<JsonElement>(Json, ct);
            var reply = body.TryGetProperty("reply", out var r) ? r.GetString() ?? "" : "";
            JsonElement? ui = body.TryGetProperty("ui", out var u) && u.ValueKind == JsonValueKind.Object ? u.Clone() : null;
            return new AgentChatResponse(reply, ui);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or Polly.CircuitBreaker.BrokenCircuitException or Polly.Timeout.TimeoutRejectedException)
        {
            if (ct.IsCancellationRequested) throw;
            _log.LogError(ex, "Agent service unavailable");
            return Degraded();
        }
    }

    public async Task<JsonElement?> ExtractAsync(JsonElement request, CancellationToken ct)
    {
        try
        {
            using var res = await _http.PostAsJsonAsync("/v1/extract", request, Json, ct);
            if (!res.IsSuccessStatusCode) { _log.LogWarning("Agent extract returned {Status}", (int)res.StatusCode); return null; }
            return await res.Content.ReadFromJsonAsync<JsonElement>(Json, ct);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or Polly.CircuitBreaker.BrokenCircuitException or Polly.Timeout.TimeoutRejectedException)
        {
            if (ct.IsCancellationRequested) throw;
            _log.LogError(ex, "Agent extract unavailable");
            return null;
        }
    }

    private static AgentChatResponse Degraded() => new(
        "I'm having trouble reaching the assistant right now. Nothing has been booked or changed. Please try again in a moment, or use the Appointments and Orders pages.",
        null, true);
}

public class LoggingNotificationService : INotificationService
{
    private readonly ILogger<LoggingNotificationService> _log;
    public LoggingNotificationService(ILogger<LoggingNotificationService> log) => _log = log;
    public Task NotifyAsync(Guid userId, string title, string message, CancellationToken ct = default)
    {
        _log.LogInformation("Notification for {UserId}: {Title}", userId, title);
        return Task.CompletedTask;
    }
}
