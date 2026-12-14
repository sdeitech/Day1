using BookingApi.Services;
using Microsoft.AspNetCore.Mvc;

namespace BookingApi.Controllers;

[ApiController]
[Route("api")]
public class BookingController : ControllerBase
{
    private readonly BookingStore _store;
    private readonly BookingAgentService _agent;

    public BookingController(BookingStore store, BookingAgentService agent)
    {
        _store = store;
        _agent = agent;
    }

    [HttpPost("chat")]
    public async Task<ActionResult<ChatResponse>> Chat([FromBody] ChatRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.Message))
            return BadRequest(new { error = "Message is required." });

        var response = await _agent.ChatAsync(request);
        return Ok(response);
    }

    [HttpGet("clinic/slots")]
    public IActionResult GetClinicSlots([FromQuery] string date = "2026-12-12")
    {
        return Ok(_store.CheckClinicSlots(date));
    }

    [HttpGet("clinic/appointments")]
    public IActionResult GetClinicAppointments([FromQuery] string patientName = "")
    {
        return Ok(_store.ListClinicAppointments(patientName));
    }

    [HttpPost("clinic/appointments")]
    public IActionResult CreateClinicAppointment([FromBody] BookClinicRequest req)
    {
        return Ok(_store.BookClinicAppointment(req.PatientName, req.Date, req.Time, req.Reason));
    }

    [HttpDelete("clinic/appointments/{id:int}")]
    public IActionResult CancelClinicAppointment(int id)
    {
        return Ok(_store.CancelClinicAppointment(id));
    }

    [HttpGet("flowers")]
    public IActionResult GetFlowers()
    {
        return Ok(_store.ListFlowers());
    }

    [HttpGet("flowers/orders")]
    public IActionResult GetFlowerOrders([FromQuery] string customerName = "")
    {
        return Ok(_store.ListFlowerOrders(customerName));
    }

    [HttpPost("flowers/orders")]
    public IActionResult CreateFlowerOrder([FromBody] PlaceFlowerOrderRequest req)
    {
        return Ok(_store.PlaceFlowerOrder(req.CustomerName, req.ItemName, req.Quantity, req.DeliveryDate));
    }

    [HttpDelete("flowers/orders/{id:int}")]
    public IActionResult CancelFlowerOrder(int id)
    {
        return Ok(_store.CancelFlowerOrder(id));
    }
}

public record BookClinicRequest(string PatientName, string Date, string Time, string Reason);
public record PlaceFlowerOrderRequest(string CustomerName, string ItemName, int Quantity, string DeliveryDate);
