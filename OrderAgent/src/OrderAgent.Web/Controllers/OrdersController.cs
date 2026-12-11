using Microsoft.AspNetCore.Mvc;
using OrderAgent.Web.Data;
using OrderAgent.Web.Models;

namespace OrderAgent.Web.Controllers;

/// <summary>Plain REST access to orders (no AI) - used by the UI side panel and integrations.</summary>
[ApiController]
[Route("api/orders")]
[Produces("application/json")]
public class OrdersController(IOrderStore store) : ControllerBase
{
    [HttpGet]
    [ProducesResponseType<IEnumerable<OrderDto>>(StatusCodes.Status200OK)]
    public ActionResult<IEnumerable<OrderDto>> List([FromQuery] string? customerId) =>
        Ok(store.GetOrders(customerId).Select(OrderDto.From));

    [HttpGet("{orderId}")]
    [ProducesResponseType<OrderDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public ActionResult<OrderDto> Get(string orderId) =>
        store.GetOrder(orderId) is { } o ? Ok(OrderDto.From(o)) : NotFound();

    [HttpPost]
    [ProducesResponseType<OrderDto>(StatusCodes.Status201Created)]
    [ProducesResponseType(StatusCodes.Status422UnprocessableEntity)]
    public ActionResult<OrderDto> Create(CreateOrderRequest request)
    {
        var order = store.PlaceOrder(
            request.CustomerId,
            request.Items.Select(i => (i.Sku, i.Quantity)),
            request.ShippingAddress);
        return CreatedAtAction(nameof(Get), new { orderId = order.OrderId }, OrderDto.From(order));
    }

    [HttpPost("{orderId}/cancel")]
    [ProducesResponseType<OrderDto>(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status422UnprocessableEntity)]
    public ActionResult<OrderDto> Cancel(string orderId) => Ok(OrderDto.From(store.CancelOrder(orderId)));
}
