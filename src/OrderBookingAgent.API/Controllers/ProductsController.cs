using Microsoft.AspNetCore.Mvc;
using OrderBookingAgent.API.Infrastructure;
using OrderBookingAgent.Application.DTOs;
using OrderBookingAgent.Application.Services;

namespace OrderBookingAgent.API.Controllers;

/// <summary>Product catalog (read-only).</summary>
[ApiController]
[Route("api/products")]
[Produces("application/json")]
public sealed class ProductsController(ProductCatalogService catalog) : ControllerBase
{
    /// <summary>Lists or searches products.</summary>
    /// <param name="search">Optional free-text search (name, category, SKU, description).</param>
    /// <param name="category">Optional exact category, e.g. Laptops.</param>
    /// <param name="take">Maximum results (1-20, default 20).</param>
    [HttpGet]
    [ProducesResponseType<IReadOnlyList<ProductDto>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> List([FromQuery] string? search, [FromQuery] string? category, [FromQuery] int take = 20, CancellationToken ct = default)
    {
        var result = await catalog.SearchAsync(search, category, take, ct);
        return result.Succeeded ? Ok(result.Data) : ApiErrors.Problem(this, result.Error!);
    }

    /// <summary>Gets one product by id.</summary>
    [HttpGet("{id:int}")]
    [ProducesResponseType<ProductDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Get(int id, CancellationToken ct)
    {
        var result = await catalog.GetDetailsAsync(id, ct);
        return result.Succeeded ? Ok(result.Data) : ApiErrors.Problem(this, result.Error!);
    }
}
