namespace Backend.Extraction;

public static class Schemas
{
    public static readonly SchemaDef Pharmacy = new("hss", "HSS - Pharmacy prescription OCR", "rx-schema 1.0", "Dispensing queue", new()
    {
        new("patientName", "Patient name", "text", true),
        new("medicationName", "Medication name", "text", true),
        new("strength", "Strength", "strength", true),
        new("frequency", "Frequency", "text", true),
        new("quantity", "Quantity", "int", true),
        new("durationDays", "Duration (days)", "int", true),
        new("prescriptionDate", "Prescription date", "date", true),
        new("prescriberName", "GP / prescriber", "text", true),
        new("prescriberRegNo", "GP registration no.", "regno", true),
        new("gpPractice", "GP practice", "text", false),
        new("patientDob", "Patient date of birth", "date", false),
        new("instructions", "Instructions", "text", false),
        new("allergies", "Allergies", "text", false)
    });

    public static readonly SchemaDef Contract = new("ess", "ESS - Contract extraction", "contract-schema 1.0", "Contract register", new()
    {
        new("contractTitle", "Contract title", "text", true),
        new("partyA", "Supplier (party A)", "text", true),
        new("partyB", "Client (party B)", "text", true),
        new("effectiveDate", "Effective date", "date", true),
        new("expiryDate", "Expiry date", "date", true),
        new("contractValue", "Contract value", "money", true),
        new("currency", "Currency", "currency", true),
        new("paymentTerms", "Payment terms", "text", true),
        new("governingLaw", "Governing law", "text", false),
        new("terminationNoticeDays", "Termination notice (days)", "int", false),
        new("renewal", "Renewal clause", "text", false),
        new("signatory", "Signed by", "text", false)
    });

    public static SchemaDef? For(string domain) => domain switch { "hss" => Pharmacy, "ess" => Contract, _ => null };
}
