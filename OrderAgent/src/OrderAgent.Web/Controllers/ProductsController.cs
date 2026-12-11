using Microsoft.AspNetCore.Mvc;
using OrderAgent.Web.Data;
using OrderAgent.Web.Models;

namespace OrderAgent.Web.Controllers;

[ApiController]
[Route("api/products")]
[Produces("application/json")]
public class ProductsController(IOrderStore store) : ControllerBase
{
    /// <summary>List products, optionally filtered by name or SKU.</summary>
    [HttpGet]
    [ProducesResponseType<IEnumerable<Product>>(StatusCodes.Status200OK)]
    public ActionResult<IEnumerable<Product>> Search([FromQuery] string? q) => Ok(store.SearchProducts(q));
}
