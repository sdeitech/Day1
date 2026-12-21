using RagAgent.Plugins;
using RagAgent.Services;

namespace RagAgent;

/// <summary>
/// Runs the tools directly, with no LLM and no Azure key, to prove the guardrails in code:
/// access control, retrieval, and the NO_RESULTS path. Run with:  dotnet run -- --selftest
/// </summary>
public static class SelfTest
{
    public static int Run(DataStore store, AuditLog audit)
    {
        int failures = 0;
        void Check(string name, bool ok)
        {
            Console.ForegroundColor = ok ? ConsoleColor.Green : ConsoleColor.Red;
            Console.WriteLine($"{(ok ? "PASS" : "FAIL")}  {name}");
            Console.ResetColor();
            if (!ok) failures++;
        }

        var mehta = new UserContext(store.FindUser("dr.mehta")!);
        var patientsAsMehta = new PatientRecordsPlugin(store, mehta, audit);

        Check("Dr. Mehta can search own patient P001",
            patientsAsMehta.SearchPatientRecords("P001", "HbA1c").Contains("DOC-P001"));
        Check("Dr. Mehta is denied patient P005",
            patientsAsMehta.SearchPatientRecords("P005", "discharge").StartsWith(ToolHelpers.AccessDenied));
        Check("Dr. Mehta is denied P005 documents (timeline tool)",
            patientsAsMehta.GetPatientDocuments("P005").StartsWith(ToolHelpers.AccessDenied));
        Check("Patient list shows only P001-P003",
            patientsAsMehta.ListMyPatients() is var list && list.Contains("P003") && !list.Contains("P004"));
        Check("Vitals timeline for P001 returns 5 documents",
            patientsAsMehta.GetPatientDocuments("P001", "Vitals").Contains("(5 document(s))"));
        Check("Date filter works (P001 vitals since 2026-09-01 = 2 docs)",
            patientsAsMehta.GetPatientDocuments("P001", "Vitals", "2026-09-01").Contains("(2 document(s))"));
        Check("Unknown topic returns NO_RESULTS",
            patientsAsMehta.SearchPatientRecords("P001", "MRI brain scan").StartsWith(ToolHelpers.NoResults));

        var arjun = new UserContext(store.FindUser("emp.arjun")!);
        var archiveAsArjun = new ProjectArchivePlugin(store, arjun, audit);
        var patientsAsArjun = new PatientRecordsPlugin(store, arjun, audit);

        Check("Arjun can search Atlas",
            archiveAsArjun.SearchProjectArchive("go-live", "PRJ-ATLAS").Contains("DOC-PRJ-ATLAS"));
        Check("Arjun is denied Orion",
            archiveAsArjun.SearchProjectArchive("clearinghouse", "PRJ-ORION").StartsWith(ToolHelpers.AccessDenied));
        Check("Arjun's search across all projects never returns Orion",
            !archiveAsArjun.SearchProjectArchive("decision vendor dashboard status").Contains("PRJ-ORION"));
        Check("Arjun (non-clinical) is denied patient records",
            patientsAsArjun.SearchPatientRecords("P001", "medication").StartsWith(ToolHelpers.AccessDenied));

        Console.WriteLine();
        Console.WriteLine(failures == 0 ? "All self-tests passed." : $"{failures} self-test(s) failed.");
        return failures == 0 ? 0 : 1;
    }
}
