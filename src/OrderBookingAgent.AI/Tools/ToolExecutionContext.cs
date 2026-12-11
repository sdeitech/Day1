using OrderBookingAgent.Application.Agent;
using OrderBookingAgent.Application.DTOs;

namespace OrderBookingAgent.AI.Tools;

/// <summary>
/// Per-request (scoped) execution context. Binds every tool to ONE session id chosen by the backend, so the model
/// can never address another customer's session, and records every tool execution for auditing and the API response.
/// </summary>
public sealed class ToolExecutionContext
{
    private readonly object _gate = new();
    private readonly List<ToolCallRecord> _records = [];
    private readonly Dictionary<int, ProductDto> _products = [];
    private readonly HashSet<string> _verifiedOrderNumbers = new(StringComparer.OrdinalIgnoreCase);
    private int _callCount;

    public string SessionId { get; private set; } = string.Empty;
    public int MaxToolCalls { get; private set; } = 20;
    public OrderSummaryDto? LatestDraft { get; private set; }
    public ConfirmOrderResultDto? ConfirmedOrder { get; private set; }

    public IReadOnlyList<ToolCallRecord> Records { get { lock (_gate) return _records.ToList(); } }
    public IReadOnlyList<ProductDto> Products { get { lock (_gate) return _products.Values.ToList(); } }
    public bool IsInitialized => SessionId.Length > 0;

    public void Initialize(string sessionId, int maxToolCalls)
    {
        SessionId = sessionId;
        MaxToolCalls = maxToolCalls;
    }

    public bool TryBeginCall() => Interlocked.Increment(ref _callCount) <= MaxToolCalls;

    public void Record(ToolCallRecord record) { lock (_gate) _records.Add(record); }

    public void AddProducts(IEnumerable<ProductDto> products)
    {
        lock (_gate)
        {
            foreach (var p in products) _products[p.ProductId] = p;
        }
    }

    public void SetDraft(OrderSummaryDto summary) => LatestDraft = summary;

    public void SetConfirmed(ConfirmOrderResultDto confirmed)
    {
        ConfirmedOrder = confirmed;
        AddVerifiedOrderNumber(confirmed.OrderNumber);
    }

    public void AddVerifiedOrderNumber(string? orderNumber)
    {
        if (string.IsNullOrWhiteSpace(orderNumber)) return;
        lock (_gate) _verifiedOrderNumbers.Add(orderNumber);
    }

    public bool IsVerifiedOrderNumber(string orderNumber) { lock (_gate) return _verifiedOrderNumbers.Contains(orderNumber); }
}
