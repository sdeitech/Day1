using System.ComponentModel;
using Microsoft.Extensions.AI;
using OllamaSharp;

namespace ClinicAgentDemo;

public class ModelAgent
{
    private const int MaxHistoryMessages = 30;

    private readonly OllamaApiClient _ollama;
    private readonly IChatClient _client;
    private readonly ChatOptions _options;
    private readonly List<ChatMessage> _history = new();

    public ModelAgent(string url, string model)
    {
        var store = new ClinicStore();
        _ollama = new OllamaApiClient(new Uri(url), model);
        _client = new ChatClientBuilder(_ollama).UseFunctionInvocation().Build();
        _options = new ChatOptions
        {
            Temperature = 0.1f,
            Tools =
            [
                AIFunctionFactory.Create(
                    ([Description("Patient full name")] string patient,
                     [Description("Appointment date in yyyy-MM-dd format")] string date,
                     [Description("Appointment time, for example 10:30 AM")] string time,
                     [Description("Reason for the visit")] string reason) => store.BookAppointment(patient, date, time, reason),
                    "book_appointment",
                    "Book a clinic appointment. Call it only when patient, date and time are all known."),
                AIFunctionFactory.Create(
                    ([Description("Appointment id number")] int appointmentId) => store.CancelAppointment(appointmentId),
                    "cancel_appointment",
                    "Cancel an existing appointment by its id."),
                AIFunctionFactory.Create(
                    ([Description("Patient name to filter by, or empty for all patients")] string patient) =>
                        store.ListAppointments(string.IsNullOrWhiteSpace(patient) ? null : patient),
                    "list_appointments",
                    "List active appointments, optionally for one patient."),
                AIFunctionFactory.Create(
                    ([Description("Patient the order is for")] string patient,
                     [Description("Item to order, for example gloves")] string item,
                     [Description("Quantity, at least 1")] int quantity) => store.OrderItem(patient, item, quantity),
                    "order_item",
                    "Order a clinic supply or medicine item for a patient."),
                AIFunctionFactory.Create(
                    ([Description("Patient name to filter by, or empty for all patients")] string patient) =>
                        store.ListOrders(string.IsNullOrWhiteSpace(patient) ? null : patient),
                    "list_orders",
                    "List orders, optionally for one patient."),
            ],
        };
        ResetHistory();
    }

    public async Task<string?> CheckConnectionAsync()
    {
        try
        {
            var models = await _ollama.ListLocalModelsAsync();
            var wanted = _ollama.SelectedModel;
            var found = models.Any(m => m.Name.Equals(wanted, StringComparison.OrdinalIgnoreCase)
                                        || m.Name.StartsWith(wanted + ":", StringComparison.OrdinalIgnoreCase));
            return found ? null : $"Model '{wanted}' is not installed. Run: ollama pull {wanted}";
        }
        catch (Exception)
        {
            return "Cannot reach the Ollama server. Start it first with: ollama serve";
        }
    }

    public async Task<string> HandleAsync(string message)
    {
        _history.Add(new ChatMessage(ChatRole.User, message));
        var response = await _client.GetResponseAsync(_history, _options);
        _history.AddRange(response.Messages);
        TrimHistory();
        var reply = response.Text?.Trim();
        return string.IsNullOrEmpty(reply) ? "Sorry, I could not come up with a reply." : reply;
    }

    private void ResetHistory()
    {
        _history.Clear();
        _history.Add(new ChatMessage(ChatRole.System,
            $"You are the assistant of a small clinic. Today is {DateTime.Now:dddd, yyyy-MM-dd}. " +
            "Use the provided tools to book, cancel and list appointments and to order and list items. " +
            "Never invent appointment ids, orders or results: always call a tool and report what it returns. " +
            "If the patient name, date or time is missing for a booking, ask the user for it instead of guessing. " +
            "Convert relative dates such as tomorrow or next Monday into yyyy-MM-dd before calling a tool. " +
            "Keep replies short and friendly."));
    }

    private void TrimHistory()
    {
        if (_history.Count <= MaxHistoryMessages) return;
        var system = _history[0];
        var recent = _history.Skip(_history.Count - (MaxHistoryMessages - 1)).ToList();
        while (recent.Count > 0 && recent[0].Role != ChatRole.User)
            recent.RemoveAt(0);
        _history.Clear();
        _history.Add(system);
        _history.AddRange(recent);
    }
}
