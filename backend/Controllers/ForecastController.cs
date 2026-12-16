using System.Text;
using Backend.Forecast;
using Microsoft.AspNetCore.Mvc;

namespace Backend.Controllers;

[ApiController]
[Route("api/forecast")]
public class ForecastController(ForecastService svc) : ControllerBase
{
    /// <summary>HSS: risk-next-day pipeline (clean, features, date split, baseline and models). Limits are the "critical threshold" and re-train the models.</summary>
    [HttpGet("hss")]
    public ActionResult<HssResult> Hss([FromQuery] double spo2Limit = 92, [FromQuery] double sbpLimit = 160)
    {
        if (spo2Limit is < 70 or > 99 || sbpLimit is < 120 or > 220) return BadRequest(new { error = "limits out of range (SpO2 70-99, systolic BP 120-220)." });
        return svc.Hss(spo2Limit, sbpLimit).Result;
    }

    /// <summary>Daily trend of one patient (for the chart).</summary>
    [HttpGet("hss/series")]
    public ActionResult<PatientSeries> HssSeries([FromQuery] string patient = "P003", [FromQuery] double spo2Limit = 92, [FromQuery] double sbpLimit = 160)
        => HssPipeline.Series(svc.Hss(spo2Limit, sbpLimit), patient);

    /// <summary>ESS: flower demand forecasting pipeline.</summary>
    [HttpGet("ess")]
    public ActionResult<EssResult> Ess() => svc.Ess();

    /// <summary>The two synthetic training files, exactly as the pipelines read them (messy on purpose).</summary>
    [HttpGet("files/{name}")]
    public IActionResult File(string name) => name switch
    {
        "hss_patient_readings.csv" => Csv(name, SyntheticData.HssCsv(svc.HssRawData)),
        "ess_flower_sales.csv" => Csv(name, SyntheticData.EssCsv(svc.EssRawData)),
        _ => NotFound(),
    };

    FileContentResult Csv(string name, string text) => File(Encoding.UTF8.GetBytes(text), "text/csv", name);
}
