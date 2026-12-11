using System.Text.Json;
using Agent.Application.Abstractions;
using Agent.Domain.Enums;
using Agent.Flourish.Integration;

namespace Agent.Flourish;

public sealed class FlourishAgent(IFlourishApiClient api) : IAgent
{
    public const string Type = "flourish-order";

    public string AgentType => Type;
    public string DefaultKey => "flourish";
    public string DefaultName => "Flourish Order Assistant";
    public string DefaultDescription => "Finds products, manages the cart, places and tracks orders with secure hosted payment.";
    public string DefaultWelcomeMessage => "Hi! Welcome to Flourish. I can help you find the perfect bouquet or plant, place an order, or check an existing order. What are you looking for today?";
    public string DefaultSystemPrompt => Resources.Read("flourish-system.md");
    public IReadOnlyList<string> DefaultRequiredFields => ["customerId", "cartId", "deliveryAddressId", "deliveryOptionId"];
    public bool UsesMockIntegrations => api.IsMock;
    public IReadOnlyList<KnowledgeSeed> SampleKnowledge => [new("Flourish customer FAQ (sample)", "flourish-faq.md", Resources.Read("flourish-knowledge.md"))];
}

internal static class Resources
{
    public static string Read(string name)
    {
        var assembly = typeof(Resources).Assembly;
        var resource = assembly.GetManifestResourceNames().First(n => n.EndsWith(name, StringComparison.Ordinal));
        using var stream = assembly.GetManifestResourceStream(resource)!;
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}

public sealed class FlourishTransactionReconciler(IFlourishApiClient api) : ITransactionReconciler
{
    public string AgentType => FlourishAgent.Type;
    public bool CanReconcile(TransactionKind kind) => kind is TransactionKind.Order or TransactionKind.OrderCancellation;

    public async Task<ReconciliationResult?> ReconcileAsync(Domain.Entities.BookingTransaction transaction, CancellationToken ct)
    {
        var order = await api.FindByIdempotencyKeyAsync(transaction.IdempotencyKey, ct);
        if (order is null) return null;
        var status = transaction.Kind == TransactionKind.Order && order.Status == "pending_payment" ? "pending_payment" : order.Status;
        return new ReconciliationResult(true, order.Id, status, JsonSerializer.Serialize(order));
    }
}
