using Microsoft.AspNetCore.Mvc;
using TravelAgent.Api.Data;
using TravelAgent.Api.Models;
using TravelAgent.Api.Services;
using TravelAgent.Api.Services.Agent;
using TravelAgent.Api.Services.Providers;

namespace TravelAgent.Api.Controllers;

[ApiController]
[Route("api/meta")]
public class MetaController(TravelAgentService agent) : ControllerBase
{
    /// <summary>Data the UI needs to build its form (airports, destinations, options).</summary>
    [HttpGet]
    public IActionResult Get() => Ok(new
    {
        origins = DestinationCatalog.Origins,
        destinations = DestinationCatalog.Destinations.Select(d => new { d.Code, d.City, d.Country, d.IsDomestic, d.Tags }),
        weatherPreferences = Enum.GetNames<WeatherPreference>().Select(n => n.ToLowerInvariant()),
        aiEnabled = agent.IsEnabled
    });
}

[ApiController]
[Route("api/recommendations")]
public class RecommendationsController(IRecommendationEngine engine) : ControllerBase
{
    /// <summary>Rank destinations by weather, temperature and budget, with flight + hotel suggestions.</summary>
    [HttpPost]
    public async Task<ActionResult<RecommendationResponse>> Post([FromBody] TripRequest request, CancellationToken ct)
        => Ok(await engine.RecommendAsync(request, ct));
}

[ApiController]
[Route("api")]
public class SearchController(IFlightProvider flights, IHotelProvider hotels, IWeatherService weather) : ControllerBase
{
    // GET /api/flights?from=DEL&to=GOI&date=2027-01-15&travelers=2
    [HttpGet("flights")]
    public async Task<IActionResult> Flights(string from, string to, DateOnly date, int travelers = 1, CancellationToken ct = default)
        => Ok(await flights.SearchAsync(from, to, date, travelers, ct));

    // GET /api/hotels?destination=GOI&checkIn=2027-01-15&checkOut=2027-01-20&guests=2
    [HttpGet("hotels")]
    public async Task<IActionResult> Hotels(string destination, DateOnly checkIn, DateOnly checkOut, int guests = 2, CancellationToken ct = default)
        => Ok(await hotels.SearchAsync(destination, checkIn, checkOut, guests, ct));

    // GET /api/weather?destination=GOI&start=2027-01-15&end=2027-01-20
    [HttpGet("weather")]
    public async Task<IActionResult> Weather(string destination, DateOnly start, DateOnly end, CancellationToken ct = default)
    {
        var d = DestinationCatalog.FindDestination(destination);
        return d is null ? NotFound(new { error = $"Unknown destination '{destination}'" })
                         : Ok(await weather.GetTripWeatherAsync(d, start, end, ct));
    }
}

[ApiController]
[Route("api/agent")]
public class AgentController(TravelAgentService agent, ILogger<AgentController> logger) : ControllerBase
{
    /// <summary>Chat with the AI travel agent. Send the whole (text) conversation each time.</summary>
    [HttpPost("chat")]
    public async Task<ActionResult<ChatResponse>> Chat([FromBody] ChatRequest request, CancellationToken ct)
    {
        try
        {
            return Ok(await agent.ChatAsync(request, ct));
        }
        catch (HttpRequestException ex)
        {
            logger.LogError(ex, "AI provider call failed");
            return StatusCode(502, new ChatResponse(
                "I couldn't reach the AI service just now. Check the API key / model name in appsettings and try again.",
                [], null, agent.IsEnabled));
        }
    }
}
