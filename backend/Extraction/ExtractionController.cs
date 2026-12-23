using Microsoft.AspNetCore.Mvc;

namespace Backend.Extraction;

public record ProcessRequest(string Domain, string? SampleId, string? Channel, string? Text, string? DocName, string? Fault);
public record ReviewRequest(string Action, Dictionary<string, string>? Fields, string? Reviewer, string? Note);
public record SettingsRequest(string Provider, int MaxAttempts, int TimeoutMs, double MinConfidence, string? By);

[ApiController]
[Route("api/extraction")]
public class ExtractionController(ExtractionStore store, ExtractionPipeline pipeline) : ControllerBase
{
    /// <summary>First use loads the dummy documents through the real pipeline, so every screen has data.</summary>
    async Task Seed(CancellationToken ct)
    {
        await store.SeedGate.WaitAsync(ct);
        try
        {
            if (store.Seeded) return;
            var cfg = new ExtractionConfig();
            foreach (var s in Samples.All)
                store.Add(await pipeline.ProcessAsync(Schemas.For(s.Domain)!, cfg, s.Title, s.Channel, s.Text, s.OcrQuality, s.Fault, CancellationToken.None));
            store.Seeded = true;
        }
        finally { store.SeedGate.Release(); }
    }

    [HttpGet("meta")]
    public async Task<IActionResult> Meta([FromQuery] string domain, CancellationToken ct)
    {
        await Seed(ct);
        var schema = Schemas.For(domain);
        if (schema == null) return BadRequest(new { error = "Domain must be hss or ess." });
        return Ok(new
        {
            schema, samples = Samples.All.Where(s => s.Domain == domain),
            channels = pipeline.Adapters.Select(a => new { a.Channel, a.Name, a.Version }),
            providers = pipeline.Providers.Select(p => new { p.Id, p.Model, p.ModelVersion, p.Available })
        });
    }

    [HttpPost("process")]
    public async Task<IActionResult> Process([FromBody] ProcessRequest req, CancellationToken ct)
    {
        await Seed(ct);
        var schema = Schemas.For(req.Domain);
        if (schema == null) return BadRequest(new { error = "Domain must be hss or ess." });
        var sample = Samples.All.FirstOrDefault(s => s.Id == req.SampleId && s.Domain == req.Domain);
        var channel = sample?.Channel ?? req.Channel ?? "";
        var text = req.Text ?? sample?.Text ?? "";
        if (pipeline.Adapters.All(a => a.Channel != channel)) return BadRequest(new { error = "Choose an input type: digital, scanned, photo or handwritten." });
        if (string.IsNullOrWhiteSpace(text)) return BadRequest(new { error = "The document is empty." });
        if (text.Length > 20000) return BadRequest(new { error = "The document is too long (20,000 characters at most)." });
        var run = await pipeline.ProcessAsync(schema, store.Config, req.DocName ?? sample?.Title ?? "Pasted document", channel, text,
            sample?.OcrQuality, req.Fault ?? sample?.Fault ?? "", ct);
        store.Add(run);
        return Ok(run);
    }

    [HttpGet("runs")]
    public async Task<IActionResult> Runs([FromQuery] string domain, CancellationToken ct) { await Seed(ct); return Ok(store.Runs(domain)); }

    [HttpGet("downstream")]
    public async Task<IActionResult> Downstream([FromQuery] string domain, CancellationToken ct) { await Seed(ct); return Ok(store.Downstream(domain)); }

    [HttpPost("review/{id:int}")]
    public IActionResult Review(int id, [FromBody] ReviewRequest req)
    {
        var run = store.Find(id);
        if (run == null) return NotFound(new { error = "Item not found." });
        if (string.IsNullOrWhiteSpace(req.Reviewer)) return BadRequest(new { error = "Enter the reviewer's name." });
        if (req.Action == "reject")
        {
            if (string.IsNullOrWhiteSpace(req.Note)) return BadRequest(new { error = "Give a reason for rejecting." });
            return store.Reject(run, req.Reviewer.Trim(), req.Note.Trim()) ? Ok(run) : Conflict(new { error = "This item is already closed." });
        }
        if (req.Action != "approve") return BadRequest(new { error = "Action must be approve or reject." });
        var issues = store.Approve(run, req.Fields ?? new(), req.Reviewer.Trim(), req.Note?.Trim() ?? "");
        return issues.Count == 0 ? Ok(run) : UnprocessableEntity(new { error = "Still blocked: " + string.Join("; ", issues.Select(i => i.Message)) });
    }

    [HttpGet("settings")]
    public IActionResult Settings() => Ok(new { config = store.Config, history = store.History });

    [HttpPut("settings")]
    public IActionResult Save([FromBody] SettingsRequest req)
    {
        if (req.MaxAttempts is < 1 or > 5) return BadRequest(new { error = "Attempts must be from 1 to 5." });
        if (req.TimeoutMs is < 1000 or > 90000) return BadRequest(new { error = "Timeout must be from 1000 to 90000 ms." });
        if (req.MinConfidence is < 0.5 or > 0.99) return BadRequest(new { error = "Minimum confidence must be from 0.5 to 0.99." });
        if (!pipeline.Providers.Any(p => p.Id == req.Provider && p.Available)) return BadRequest(new { error = "That provider is not available (a live model needs an API key)." });
        store.Update(new() { Provider = req.Provider, MaxAttempts = req.MaxAttempts, TimeoutMs = req.TimeoutMs, MinConfidence = req.MinConfidence }, req.By ?? "Admin");
        return Settings();
    }

    [HttpPost("reset")]
    public async Task<IActionResult> Reset(CancellationToken ct) { store.Reset(); await Seed(ct); return Ok(new { ok = true }); }
}
