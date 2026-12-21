using System.ComponentModel;
using Microsoft.SemanticKernel;
using RagAgent.Services;
using static RagAgent.Plugins.ToolHelpers;

namespace RagAgent.Plugins;

/// <summary>
/// Healthcare (HSES) tools. Every tool checks access in code BEFORE touching any data,
/// so the LLM can never read a record the current user is not authorized to see.
/// </summary>
public sealed class PatientRecordsPlugin
{
    private readonly DataStore _store;
    private readonly UserContext _user;
    private readonly AuditLog _audit;

    public PatientRecordsPlugin(DataStore store, UserContext user, AuditLog audit)
    {
        _store = store;
        _user = user;
        _audit = audit;
    }

    [KernelFunction("list_my_patients")]
    [Description("Lists the patients the current user is authorized to see (ID and name). Use this to map a patient name to a patient ID.")]
    public string ListMyPatients()
    {
        var patients = _store.PatientDocuments
            .Where(d => _user.CanAccessPatient(d.PatientId))
            .Select(d => $"{d.PatientId} - {d.PatientName}")
            .Distinct()
            .OrderBy(x => x)
            .ToList();

        _audit.Record(_user.Current, "list_my_patients", "-", allowed: true);
        return patients.Count == 0
            ? "The current user is not assigned to any patients."
            : "Patients you are authorized to see:\n" + string.Join("\n", patients);
    }

    [KernelFunction("search_patient_records")]
    [Description("Searches one patient's records (clinical notes, lab reports, medication records, discharge summaries, vitals) for a topic. Returns the best-matching documents with source IDs.")]
    public string SearchPatientRecords(
        [Description("Patient ID, for example P001")] string patientId,
        [Description("What to look for, for example 'HbA1c', 'medications', 'discharge'")] string query,
        [Description("Optional start date, yyyy-MM-dd")] string? fromDate = null,
        [Description("Optional end date, yyyy-MM-dd")] string? toDate = null)
    {
        if (!_user.CanAccessPatient(patientId))
        {
            _audit.Record(_user.Current, "search_patient_records", patientId, allowed: false);
            return $"{AccessDenied}: {_user.Current.Name} is not authorized to view records for patient '{patientId}'.";
        }

        _audit.Record(_user.Current, "search_patient_records", patientId, allowed: true);
        var docs = FilterByDate(
            _store.PatientDocuments.Where(d => d.PatientId.Equals(patientId.Trim(), StringComparison.OrdinalIgnoreCase)),
            fromDate, toDate);

        var hits = KeywordSearch.Search(docs, query, top: 6).Select(h => h.Doc);
        return Format(hits, $"Search results for patient {patientId}, query '{query}'");
    }

    [KernelFunction("get_patient_documents")]
    [Description("Returns ALL of one patient's documents in date order, optionally filtered by type and date range. Use this for timelines, history and trends (for example all 'Vitals' documents for a vital-sign trend).")]
    public string GetPatientDocuments(
        [Description("Patient ID, for example P001")] string patientId,
        [Description("Optional document type: Clinical Note, Lab Report, Medication Record, Discharge Summary, Vitals")] string? documentType = null,
        [Description("Optional start date, yyyy-MM-dd")] string? fromDate = null,
        [Description("Optional end date, yyyy-MM-dd")] string? toDate = null)
    {
        if (!_user.CanAccessPatient(patientId))
        {
            _audit.Record(_user.Current, "get_patient_documents", patientId, allowed: false);
            return $"{AccessDenied}: {_user.Current.Name} is not authorized to view records for patient '{patientId}'.";
        }

        _audit.Record(_user.Current, "get_patient_documents", patientId, allowed: true);
        var docs = _store.PatientDocuments.Where(d => d.PatientId.Equals(patientId.Trim(), StringComparison.OrdinalIgnoreCase));
        docs = FilterByDate(FilterByType(docs, documentType), fromDate, toDate).OrderBy(d => d.Date);
        return Format(docs, $"Documents for patient {patientId}");
    }
}
