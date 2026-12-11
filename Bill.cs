using System.Text;

namespace HospitalBilling;

public sealed record InvoiceLine(int No, MedicineRequest Requested, PricedMedicine Priced)
{
    public decimal Amount => Priced.UnitMrp * Requested.Quantity;
    public bool WasCorrected => !Priced.Name.Equals(Requested.Name, StringComparison.OrdinalIgnoreCase);
}

public sealed class Invoice
{
    private const decimal GstPercent = 12m;

    public PatientInfo Patient { get; }
    public IReadOnlyList<InvoiceLine> Lines { get; }
    public decimal Subtotal { get; }
    public decimal Gst { get; }
    public decimal GrandTotal => Subtotal + Gst;

    public Invoice(PatientInfo patient, IReadOnlyList<MedicineRequest> requests, IReadOnlyList<PricedMedicine> prices)
    {
        Patient = patient;
        Lines = requests.Zip(prices, (r, p) => (r, p))
            .Select((pair, i) => new InvoiceLine(i + 1, pair.r, pair.p))
            .ToList();
        Subtotal = Lines.Sum(l => l.Amount);
        Gst = decimal.Round(Subtotal * GstPercent / 100m, 2, MidpointRounding.AwayFromZero);
    }

    public string Render()
    {
        const int width = 68;
        var divider = new string('=', width);
        var thin = new string('-', width);
        var text = new StringBuilder();

        text.AppendLine(divider)
            .AppendLine("HOSPITAL PHARMACY - ITEMIZED BILL".PadLeft((width + 33) / 2))
            .AppendLine(divider)
            .AppendLine($"Name: {Patient.Name}    Age: {Patient.Age}    Gender: {Patient.Gender}")
            .AppendLine(thin)
            .AppendLine($"{"No",-4}{"Medicine",-25}{"Form",-8}{"Qty",5}{"MRP/Unit",12}{"Amount",14}")
            .AppendLine(thin);

        foreach (var line in Lines)
        {
            var mrp = $"{line.Priced.UnitMrp:0.00}{(line.Priced.IsOverride ? "*" : " ")}";
            text.AppendLine($"{line.No,-4}{Fit(line.Priced.Name, 24),-25}{line.Requested.Form,-8}{line.Requested.Quantity,5}{mrp,12}{line.Amount,14:0.00}");
        }

        text.AppendLine(thin)
            .AppendLine(Total("Subtotal", Subtotal))
            .AppendLine(Total($"GST @ {GstPercent}%", Gst))
            .AppendLine(Total("GRAND TOTAL", GrandTotal))
            .AppendLine(divider);

        var notes = new List<string>();
        if (Lines.Any(l => l.Priced.IsOverride)) notes.Add("* Price set manually");
        notes.AddRange(Lines.Where(l => l.WasCorrected).Select(l => $"Spelling fixed: {l.Requested.Name} -> {l.Priced.Name}"));
        notes.AddRange(Lines.Where(l => !l.Priced.IsKnown).Select(l => $"Not recognised: {l.Priced.Name} (price is a guess)"));
        notes.Add("All prices are estimated Indian MRP in Rs.");

        foreach (var note in notes) text.AppendLine(note);
        return text.ToString();

        static string Total(string label, decimal value) => $"{label + ":",54}{value,14:0.00}";
        static string Fit(string value, int max) => value.Length <= max ? value : value[..(max - 2)] + "..";
    }
}
