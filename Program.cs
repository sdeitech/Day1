using HospitalBilling;
using static HospitalBilling.ConsoleInput;

var apiKey = Environment.GetEnvironmentVariable("GEMINI_API_KEY");
if (string.IsNullOrWhiteSpace(apiKey))
{
    Console.WriteLine("Set GEMINI_API_KEY before running.");
    return;
}

var model = Environment.GetEnvironmentVariable("GEMINI_MODEL") is { Length: > 0 } m ? m : "gemini-2.5-flash";

Console.WriteLine("---------- Hospital Billing Agent ----------\n");

Console.WriteLine("[Patient details]");
var patient = new PatientInfo(
    RequiredText("Name   : "),
    Number("Age    : ", 0, 120),
    Pick<Gender>("Gender "));

Console.WriteLine("\n[Medicines]  (press Enter on an empty name when done)");
var medicines = new List<MedicineRequest>();
while (true)
{
    var name = Line($"\nItem {medicines.Count + 1} name : ");
    if (name.Length == 0)
    {
        if (medicines.Count > 0) break;
        Console.WriteLine("  Add at least one medicine.");
        continue;
    }

    var quantity = Number("Quantity    : ", 1, 1000);
    var form = Pick<DosageForm>("Form       ");
    medicines.Add(new MedicineRequest(name, quantity, form));
}

var agent = new BillingAgent(apiKey, model, patient, medicines);

Console.WriteLine("\nPreparing bill, please wait...\n");
if (await Run(agent.CreateInvoiceAsync()) is not { } invoice) return;
Console.WriteLine(invoice.Render());

Console.WriteLine("You can now change prices, e.g. \"make Dolo 650 Rs 35\". Type 'done' to finish.");
while (true)
{
    var message = Line("\nYou: ");
    if (message.Equals("done", StringComparison.OrdinalIgnoreCase)) break;
    if (message.Length == 0) continue;

    if (await Run(agent.ReviseAsync(message)) is { } revised)
        Console.WriteLine("\n" + revised.Render());
}

Console.WriteLine("\nThank you. Get well soon!");

static async Task<Invoice?> Run(Task<Invoice> work)
{
    try
    {
        return await work;
    }
    catch (HttpRequestException ex)
    {
        Console.WriteLine($"AI service error. {ex.Message}");
    }
    catch (TaskCanceledException)
    {
        Console.WriteLine("The AI service took too long to answer. Please try again.");
    }
    catch (FormatException ex)
    {
        Console.WriteLine($"{ex.Message} Please try again.");
    }
    return null;
}
