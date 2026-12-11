using System.Text.Json.Nodes;

namespace BookingAgent.Abstractions;

/// <summary>Identity comes from your app's auth (JWT), never from the model.</summary>
public record UserContext(string UserId);

public record ValidationResult(bool Ok, string Message);

public record BookingResult(bool Success, string? BookingId, string Message);

/// <summary>
/// The only thing that changes between domains. The agent core is generic;
/// each provider supplies its prompt, its tool schemas, and the real booking logic.
/// </summary>
public interface IBookingProvider
{
    string Name { get; }

    /// <summary>Domain rules and tone, appended to the agent's base system prompt.</summary>
    string SystemPrompt { get; }

    /// <summary>JSON schema of the criteria for searching availability.</summary>
    JsonObject SearchSchema { get; }

    /// <summary>JSON schema of the details needed to create a booking.</summary>
    JsonObject BookingSchema { get; }

    Task<string> SearchAsync(JsonObject criteria, UserContext user, CancellationToken ct);

    /// <summary>Validate in code (availability, permissions, rules). Returns a human summary to confirm.</summary>
    Task<ValidationResult> ValidateAsync(JsonObject details, UserContext user, CancellationToken ct);

    Task<BookingResult> CreateAsync(JsonObject details, UserContext user, string idempotencyKey, CancellationToken ct);

    Task<string> GetAsync(string bookingId, UserContext user, CancellationToken ct);

    Task<BookingResult> CancelAsync(string bookingId, UserContext user, CancellationToken ct);
}
