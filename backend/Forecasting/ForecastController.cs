using Microsoft.AspNetCore.Mvc;

namespace Backend.Forecasting;

/// <summary>Trends and prediction (16 Dec assignment): HSS risk flags and ESS demand forecasts. Built-in synthetic data, or upload your own CSV.</summary>
[ApiController]
[Route("api/forecast")]
public class ForecastController(HssForecastService hss, EssForecastService ess) : ControllerBase
{
    /// <summary>HSS: tomorrow-risk model vs "same status as today" baseline. threshold = probability needed to raise a flag.</summary>
    [HttpGet("hss")]
    public HssResult Hss([FromQuery] double threshold = 0.5, [FromQuery] string? patientId = null) => hss.Run(threshold, patientId);

    /// <summary>ESS: next-day units sold per flower, model vs "same day last week".</summary>
    [HttpGet("ess")]
    public EssResult Ess([FromQuery] string? flower = null) => ess.Run(flower);

    /// <summary>Replace HSS data with an uploaded CSV (patient_id, timestamp, heart_rate, systolic_bp, spo2, optional device_id).</summary>
    [HttpPost("hss/upload")]
    [RequestSizeLimit(40_000_000)]
    public async Task<IActionResult> UploadHss(IFormFile file) => await Load(file, (t, n) => hss.LoadCsv(t, n));

    /// <summary>Replace ESS data with an uploaded CSV (date, flower, units_sold, optional opening_stock, stockout_flag, promotion, price, units_wasted).</summary>
    [HttpPost("ess/upload")]
    [RequestSizeLimit(40_000_000)]
    public async Task<IActionResult> UploadEss(IFormFile file) => await Load(file, (t, n) => ess.LoadCsv(t, n));

    [HttpPost("hss/reset")] public IActionResult ResetHss() { hss.Reset(); return NoContent(); }
    [HttpPost("ess/reset")] public IActionResult ResetEss() { ess.Reset(); return NoContent(); }

    /// <summary>Download the built-in demo data as a CSV: edit it, or use it as the template for your own file.</summary>
    [HttpGet("hss/sample")] public IActionResult SampleHss() => File(System.Text.Encoding.UTF8.GetBytes(hss.SampleCsv()), "text/csv", "hss_patient_readings.csv");
    [HttpGet("ess/sample")] public IActionResult SampleEss() => File(System.Text.Encoding.UTF8.GetBytes(ess.SampleCsv()), "text/csv", "ess_flower_sales.csv");

    async Task<IActionResult> Load(IFormFile? file, Action<string, string> load)
    {
        if (file == null || file.Length == 0) return BadRequest(new { error = "Choose a CSV file." });
        try
        {
            using var rd = new StreamReader(file.OpenReadStream());
            load(await rd.ReadToEndAsync(), file.FileName);
            return NoContent();
        }
        catch (InvalidDataException e) { return BadRequest(new { error = e.Message }); }
        catch (Exception e) when (e is FormatException or InvalidOperationException) { return BadRequest(new { error = "Could not read the file: " + e.Message }); }
    }
}
