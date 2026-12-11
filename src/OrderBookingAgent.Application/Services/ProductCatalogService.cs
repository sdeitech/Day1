using Microsoft.Extensions.Options;
using OrderBookingAgent.Application.Abstractions;
using OrderBookingAgent.Application.Common;
using OrderBookingAgent.Application.DTOs;
using OrderBookingAgent.Application.Options;
using OrderBookingAgent.Application.Validation;
using OrderBookingAgent.Domain.Entities;
using OrderBookingAgent.Domain.Enums;

namespace OrderBookingAgent.Application.Services;

/// <summary>Deterministic catalog, inventory and price lookups. The only source of product facts for the agent.</summary>
public sealed class ProductCatalogService(IProductRepository products, PricingService pricing, IOptions<CommerceOptions> options)
{
    private static readonly HashSet<string> StopWords = new(StringComparer.OrdinalIgnoreCase)
    {
        "a", "an", "the", "i", "me", "my", "we", "want", "wants", "need", "needs", "buy", "order", "get", "some", "any",
        "please", "for", "of", "to", "and", "or", "with", "show", "list", "find", "search", "do", "you", "have", "what",
        "which", "is", "are", "looking", "available", "can", "could", "would", "like", "in", "on", "your", "all", "products", "product"
    };

    private readonly CommerceOptions _options = options.Value;

    public async Task<ServiceResult<IReadOnlyList<ProductDto>>> SearchAsync(string? query, string? category, int maxResults, CancellationToken ct = default)
    {
        if (query is { Length: > 100 }) return ServiceResult<IReadOnlyList<ProductDto>>.Failure(ErrorCodes.ValidationFailed, "Search text must be at most 100 characters.");
        maxResults = Math.Clamp(maxResults <= 0 ? 5 : maxResults, 1, 20);

        var all = await products.ListAsync(string.IsNullOrWhiteSpace(category) ? null : category.Trim(), ct);
        var tokens = Tokenize(query);

        IEnumerable<Product> results;
        if (tokens.Count == 0)
        {
            results = all.Where(p => p.Status != ProductStatus.Discontinued).OrderBy(p => p.Category).ThenBy(p => p.Name);
        }
        else
        {
            results = all
                .Select(p => (Product: p, Score: Score(p, tokens)))
                .Where(x => x.Score > 0)
                .OrderByDescending(x => x.Score)
                .ThenByDescending(x => x.Product.IsOrderable)
                .ThenBy(x => x.Product.Name)
                .Select(x => x.Product);
        }

        return ServiceResult<IReadOnlyList<ProductDto>>.Success(results.Take(maxResults).Select(p => p.ToDto()).ToList());
    }

    public async Task<ServiceResult<ProductDto>> GetDetailsAsync(int productId, CancellationToken ct = default)
    {
        var product = await products.GetByIdAsync(productId, ct);
        return product is null
            ? ServiceResult<ProductDto>.Failure(ErrorCodes.ProductNotFound, $"No product exists with id {productId}.")
            : ServiceResult<ProductDto>.Success(product.ToDto());
    }

    public async Task<ServiceResult<InventoryCheckDto>> CheckInventoryAsync(int productId, int quantity, CancellationToken ct = default)
    {
        var qtyErrors = InputValidator.ValidateQuantity(quantity, _options.MaxQuantityPerLine);
        if (qtyErrors.Count > 0) return ServiceResult<InventoryCheckDto>.Failure(ErrorCodes.InvalidQuantity, qtyErrors[0]);

        var product = await products.GetByIdAsync(productId, ct);
        if (product is null) return ServiceResult<InventoryCheckDto>.Failure(ErrorCodes.ProductNotFound, $"No product exists with id {productId}.");

        var available = product.IsOrderable && product.HasStock(quantity);
        var message = !product.IsOrderable
            ? $"{product.Name} is {product.Status.ToString().ToLowerInvariant()} and cannot be ordered."
            : available
                ? $"{quantity} unit(s) of {product.Name} are available ({product.AvailableQuantity} in stock)."
                : $"Only {product.AvailableQuantity} unit(s) of {product.Name} are in stock; {quantity} requested.";

        return ServiceResult<InventoryCheckDto>.Success(new InventoryCheckDto(product.Id, product.Name, quantity, product.AvailableQuantity,
            product.IsOrderable, available, message));
    }

    public async Task<ServiceResult<PriceQuoteDto>> GetPriceAsync(int productId, int quantity, CancellationToken ct = default)
    {
        var qtyErrors = InputValidator.ValidateQuantity(quantity, _options.MaxQuantityPerLine);
        if (qtyErrors.Count > 0) return ServiceResult<PriceQuoteDto>.Failure(ErrorCodes.InvalidQuantity, qtyErrors[0]);

        var product = await products.GetByIdAsync(productId, ct);
        return product is null
            ? ServiceResult<PriceQuoteDto>.Failure(ErrorCodes.ProductNotFound, $"No product exists with id {productId}.")
            : ServiceResult<PriceQuoteDto>.Success(pricing.QuoteLine(product, quantity));
    }

    private static List<string> Tokenize(string? query)
    {
        if (string.IsNullOrWhiteSpace(query)) return [];
        var raw = new string(query.ToLowerInvariant().Select(c => char.IsLetterOrDigit(c) || c == '-' ? c : ' ').ToArray());
        return raw.Split(' ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Where(t => !StopWords.Contains(t))
            .Select(Singularize)
            .Distinct()
            .ToList();
    }

    private static string Singularize(string token)
    {
        if (token.Length > 4 && token.EndsWith("ies", StringComparison.Ordinal)) return token[..^3] + "y";
        if (token.Length > 4 && (token.EndsWith("ches", StringComparison.Ordinal) || token.EndsWith("shes", StringComparison.Ordinal) || token.EndsWith("xes", StringComparison.Ordinal))) return token[..^2];
        if (token.Length > 3 && token.EndsWith('s') && !token.EndsWith("ss", StringComparison.Ordinal)) return token[..^1];
        return token;
    }

    private static int Score(Product p, IReadOnlyList<string> tokens)
    {
        var name = p.Name.ToLowerInvariant();
        var category = p.Category.ToLowerInvariant();
        var sku = p.Sku.ToLowerInvariant();
        var description = p.Description.ToLowerInvariant();
        var score = 0;
        var matched = 0;

        foreach (var token in tokens)
        {
            var tokenScore = 0;
            if (sku == token) tokenScore += 10;
            if (name.Contains(token, StringComparison.Ordinal)) tokenScore += 4;
            if (category.Contains(token, StringComparison.Ordinal)) tokenScore += 3;
            if (sku.Contains(token, StringComparison.Ordinal)) tokenScore += 2;
            if (description.Contains(token, StringComparison.Ordinal)) tokenScore += 1;
            if (tokenScore > 0) matched++;
            score += tokenScore;
        }

        // Reward products matching every meaningful token (e.g. "wireless mouse" beats "wireless keyboard").
        return matched == tokens.Count ? score + 5 : score;
    }
}
