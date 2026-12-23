namespace Backend.Extraction;

public record Sample(string Id, string Domain, string Channel, string Title, string Expect, string Text, double? OcrQuality = null, string Fault = "");

/// <summary>Dummy documents (all names and numbers invented). Image-based inputs are represented by their OCR text.</summary>
public static class Samples
{
    static string Rx(string patient, string med, string date, string qty = "Quantity: 21") =>
        $"Riverside GP Practice\nPatient: {patient}\nMedication: {med}\nDirections: take three times daily\nDuration: 7 days\n{qty}\nDate: {date}\nPrescriber: Dr Meera Shah\nGMC: 7012345";

    static string Agreement(string title, string from, string to, string value = "Contract Value: GBP 48,000") =>
        $"{title}\nSupplier: Brightline Facilities Ltd\nClient: World Archives Ltd\nEffective Date: {from}\nExpiry Date: {to}\n{value}\nPayment Terms: 30 days from invoice\nGoverning Law: England and Wales\nTermination: either party may end it with notice of 60 days\nSigned by: A. Patel";

    public static readonly List<Sample> All = new()
    {
        new("rx-digital", "hss", "digital", "E-prescription (digital)", "Accepted",
            Rx("John Carter", "Amoxicillin 500 mg capsules", "2026-12-14") + "\nDOB: 1984-05-21\nAllergies: none known"),
        new("rx-scan-date", "hss", "scanned", "Scanned script with date 030426", "Needs review: ambiguous date",
            Rx("Aisha Khan", "Amoxicillin 500 mg", "030426")),
        new("rx-scan-ocr", "hss", "scanned", "Poor scan with OCR errors", "Needs review: corrected characters",
            Rx("Peter Hall", "Amoxici1lin 5OOmg", "18 December 2026")),
        new("rx-photo-noqty", "hss", "photo", "Phone photo, quantity hidden", "Needs review: mandatory field missing",
            Rx("Maria Lopez", "Amoxi-\ncillin 250 mg", "15/12/2026", "[glare]")),
        new("rx-photo-blur", "hss", "photo", "Blurred photo", "Needs review: low confidence",
            Rx("Tom Evans", "Amoxicillin 500 mg", "16/12/2026"), 0.6),
        new("rx-hand", "hss", "handwritten", "Handwritten note with shorthand", "Accepted",
            "Dr R. Mehta GMC 6543210\nHillview Surgery\n17/12/2026\nPt: Sam Green\nRx Amoxicillin 500mg caps\n1 cap TDS x 5/7\nQty 15"),
        new("rx-hand-qty", "hss", "handwritten", "Handwritten, quantity does not match", "Needs review: quantity check",
            "Dr R. Mehta GMC 6543210\n19/12/2026\nPt: Lily Brown\nRx Metformin 500mg\n1 tab BD x 2/52\nQty 14"),
        new("rx-timeout", "hss", "digital", "Model times out once", "Accepted on attempt 2",
            Rx("Omar Ali", "Cetirizine 10 mg", "2026-12-20"), null, "timeout-once"),
        new("rx-badjson", "hss", "scanned", "Model returns broken JSON twice", "Accepted on attempt 3",
            Rx("Grace Lee", "Ibuprofen 400 mg", "21/12/2026"), null, "badjson-twice"),
        new("rx-down", "hss", "photo", "Model keeps timing out", "Failed: review queue after all attempts",
            Rx("Noah White", "Amoxicillin 500 mg", "22/12/2026"), null, "always-timeout"),

        new("ct-digital", "ess", "digital", "Digital contract", "Accepted",
            Agreement("Facilities Services Agreement", "2027-01-01", "2027-12-31") + "\nRenewal: by written agreement only"),
        new("ct-scan-date", "ess", "scanned", "Scanned contract with date 05/06/2027", "Needs review: ambiguous date",
            Agreement("Records Storage Agreement", "05/06/2027", "31/12/2027")),
        new("ct-scan-ocr", "ess", "scanned", "Poor scan with OCR errors", "Needs review: corrected characters",
            Agreement("Courier Services Contract", "15 January 2027", "31 December 2027").Replace("notice of 60 days", "notice of 6O days")),
        new("ct-photo-novalue", "ess", "photo", "Photo, value hidden", "Needs review: mandatory field missing",
            Agreement("Cleaning Services Contract", "13/01/2027", "31/12/2027", "[glare]")),
        new("ct-hand", "ess", "handwritten", "Handwritten memorandum", "Accepted",
            "Maintenance Agreement\nSupplier: Northgate Repairs\nClient: World Archives Ltd\nStart date: 20 January 2027\nEnd date: 19 January 2028\nFee: £12,500\nPayment: quarterly in advance"),
        new("ct-dates", "ess", "digital", "Expiry before start", "Needs review: invalid dates",
            Agreement("Software Support Agreement", "2027-06-30", "2027-01-31")),
        new("ct-timeout", "ess", "digital", "Model times out once", "Accepted on attempt 2",
            Agreement("Security Services Agreement", "2027-02-01", "2028-01-31"), null, "timeout-once"),
        new("ct-down", "ess", "scanned", "Model keeps timing out", "Failed: review queue after all attempts",
            Agreement("Catering Services Agreement", "2027-03-01", "2028-02-29"), null, "always-timeout"),
        new("ct-auth", "ess", "digital", "Provider rejects the key", "Failed: not retried",
            Agreement("Print Services Agreement", "2027-04-01", "2028-03-31"), null, "auth")
    };
}
