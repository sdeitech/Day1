using System.Text.Json.Serialization;

namespace Backend.Models;

public class ShipmentData
{
    [JsonPropertyName("customer_name")] public string? CustomerName { get; set; }
    [JsonPropertyName("company")] public string? Company { get; set; }
    [JsonPropertyName("contact_phone")] public string? ContactPhone { get; set; }
    [JsonPropertyName("contact_email")] public string? ContactEmail { get; set; }
    [JsonPropertyName("origin_city")] public string? OriginCity { get; set; }
    [JsonPropertyName("origin_pincode")] public string? OriginPincode { get; set; }
    [JsonPropertyName("destination_city")] public string? DestinationCity { get; set; }
    [JsonPropertyName("destination_pincode")] public string? DestinationPincode { get; set; }
    [JsonPropertyName("commodity")] public string? Commodity { get; set; }
    [JsonPropertyName("package_type")] public string? PackageType { get; set; }
    [JsonPropertyName("package_count")] public int? PackageCount { get; set; }
    [JsonPropertyName("weight_kg")] public double? WeightKg { get; set; }
    [JsonPropertyName("dimensions")] public string? Dimensions { get; set; }
    [JsonPropertyName("hazardous")] public bool? Hazardous { get; set; }
    [JsonPropertyName("pickup_date")] public string? PickupDate { get; set; }
    [JsonPropertyName("vehicle_type")] public string? VehicleType { get; set; }
    [JsonPropertyName("insurance_required")] public bool? InsuranceRequired { get; set; }
}

public record ShipmentExtractResponse(ShipmentData Data, List<string> MissingRequired, string Mode, string? Warning, List<string> Inferred, Dictionary<string, List<string>> Evidence);
