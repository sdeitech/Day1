namespace Backend.Flms;

/// <summary>
/// In-memory, multi-tenant dummy data for the FLMS agent. Every tenant gets its own TenantData object (stand-in for
/// "each tenant has its own database"); the logged-in user's tenant is the only one the agent can reach.
/// </summary>
public class FlmsStore
{
    public readonly DateTime Today = DateTime.Today;
    public List<FlmsUser> Users { get; } = new();
    readonly Dictionary<int, TenantData> _tenants = new();

    record Def(string Code, string Name, string Bu, int Pm, double Budget, int Dur, int Elapsed, double Pf, double Cf, bool Slow);

    public FlmsStore()
    {
        Users.AddRange(new[]
        {
            new FlmsUser(1, "Priya Nair", "PM", 1, "Northwind Engineering", "Infrastructure"),
            new FlmsUser(2, "Tom Reed", "PM", 1, "Northwind Engineering", "Digital"),
            new FlmsUser(3, "Elena Park", "BUHead", 1, "Northwind Engineering", "Infrastructure"),
            new FlmsUser(4, "David Chen", "BUHead", 1, "Northwind Engineering", "Digital"),
            new FlmsUser(5, "Rachel Quinn", "Admin", 1, "Northwind Engineering", null),
            new FlmsUser(6, "Sara Lopez", "PM", 2, "Contoso Health IT", "Clinical Systems"),
            new FlmsUser(7, "Mark Hill", "BUHead", 2, "Contoso Health IT", "Clinical Systems"),
            new FlmsUser(8, "Nina Ortiz", "Admin", 2, "Contoso Health IT", null)
        });

        Seed(1, "Northwind Engineering", 11, new[]
        {
            new Def("NW-101", "Harbour Bridge Retrofit", "Infrastructure", 1, 2_400_000, 40, 26, 0.78, 1.12, false),
            new Def("NW-102", "Metro Signal Upgrade", "Infrastructure", 1, 1_800_000, 32, 20, 0.98, 1.01, false),
            new Def("NW-103", "Depot Solar Canopy", "Infrastructure", 2, 950_000, 24, 14, 0.90, 1.08, false),
            new Def("NW-104", "Citizen Portal Revamp", "Digital", 2, 620_000, 28, 22, 0.86, 1.00, false),
            new Def("NW-105", "Fleet Telematics Platform", "Digital", 2, 1_150_000, 36, 30, 1.00, 1.19, false),
            new Def("NW-106", "Data Lake Migration", "Digital", 1, 780_000, 20, 8, 1.03, 0.98, false),
            new Def("NW-107", "Warehouse Automation", "Infrastructure", 1, 3_100_000, 52, 34, 0.94, 1.05, false),
            new Def("NW-108", "Mobile Inspection App", "Digital", 2, 410_000, 16, 15, 0.84, 1.10, true)
        });
        Seed(2, "Contoso Health IT", 23, new[]
        {
            new Def("CH-201", "EHR Upgrade", "Clinical Systems", 6, 2_200_000, 44, 30, 0.88, 1.10, false),
            new Def("CH-202", "Lab Interface Gateway", "Clinical Systems", 6, 540_000, 18, 12, 1.00, 1.00, false),
            new Def("CH-203", "Patient Booking App", "Patient Experience", 6, 690_000, 26, 18, 0.95, 1.04, false),
            new Def("CH-204", "Radiology PACS Refresh", "Clinical Systems", 6, 1_300_000, 30, 28, 0.80, 1.15, true)
        });

        foreach (var t in _tenants.Values) FlmsAgent.Run(t, Today, "Scheduled (overnight)", null);
    }

    public TenantData Tenant(int id) => _tenants[id];

    // ------------------------------------------------------------------ dummy data
    static double Plan(double t) { t = Math.Clamp(t, 0, 1); return 0.5 * t + 0.5 * (3 * t * t - 2 * t * t * t); }

    static readonly (string Title, double P, int Days, double CostPct, string Fix)[] RiskTemplates =
    {
        ("Key vendor delivery delay", 0.40, 14, 0.030, "Pre-order long-lead items and agree a penalty clause"),
        ("Scope change requests from client", 0.35, 10, 0.025, "Freeze scope and route changes through change control"),
        ("Specialist resource unavailable", 0.30, 12, 0.015, "Line up a backup contractor now"),
        ("Approval or regulatory delay", 0.25, 20, 0.010, "Submit the approval pack early and book review slots"),
        ("Integration defects found late", 0.45, 8, 0.020, "Start integration testing two weeks earlier")
    };
    static readonly string[] TaskNames = { "Requirements", "Design", "Build", "Integration", "Testing", "Go-live prep" };
    static readonly double[] TaskWeights = { 0.10, 0.20, 0.30, 0.15, 0.15, 0.10 };
    static readonly string[] MsNames = { "Requirements sign-off", "Design approval", "Build complete", "Integration complete", "Testing and UAT sign-off", "Go-live" };
    static readonly double[] MsBilling = { 0.10, 0.15, 0.25, 0.15, 0.15, 0.20 };
    static readonly string[] MsDesc =
    {
        "Client confirms the scope, so design can start without further scope changes.",
        "Client approves the design, so build can start on an agreed baseline.",
        "All planned features are built and handed to integration.",
        "Components work together end to end in the test environment.",
        "Testing is finished and the client signs off the results.",
        "The solution is live and handed to operations."
    };
    static readonly string[][] MsDeliverables =
    {
        new[] { "Requirements specification", "Scope and assumptions log", "Client sign-off" },
        new[] { "Solution design document", "Design review held", "Client approval" },
        new[] { "Core features built", "Code review completed", "Build handed to integration" },
        new[] { "Components integrated", "Integration test report", "Defect list agreed" },
        new[] { "Test execution complete", "UAT signed by client", "Open defects accepted" },
        new[] { "Go-live checklist done", "Cut-over completed", "Handover to operations" }
    };
    static readonly string[] Causes =
    {
        "vendor delivery arrived late", "scope change request added work", "key engineer was on leave", "rework needed after design review",
        "client approval took longer than planned", "environment was not ready"
    };

    void Seed(int tenantId, string name, int seed, Def[] defs)
    {
        var t = new TenantData { TenantId = tenantId, Name = name };
        _tenants[tenantId] = t;
        var rnd = new Random(seed);
        int n = 0;
        foreach (var d in defs)
        {
            int pid = tenantId * 100 + (++n);
            var start = Today.AddDays(-7 * d.Elapsed);
            var plannedEnd = start.AddDays(7 * d.Dur);
            t.Projects.Add(new Project(pid, tenantId, d.Code, d.Name, d.Bu, d.Pm, start, plannedEnd, d.Budget, d.Budget));

            // weekly actuals: planned value, earned value, actual cost
            var weeks = new List<WeekPoint>(); double act = 0, ac = 0;
            for (int w = 0; w <= d.Elapsed; w++)
            {
                double planned = Plan((double)w / d.Dur);
                if (w > 0)
                {
                    double inc = (Plan((double)w / d.Dur) - Plan((double)(w - 1) / d.Dur)) * d.Pf * (0.85 + 0.3 * rnd.NextDouble()) * (d.Slow && w > d.Elapsed - 5 ? 0.7 : 1);
                    act = Math.Min(0.985, act + inc);
                }
                double ev = d.Budget * act;
                double cf = 1 + (d.Cf - 1) * Math.Pow((double)w / Math.Max(1, d.Elapsed), 0.7) + (rnd.NextDouble() - 0.5) * 0.03;
                ac = Math.Max(ac, ev * cf + (w is > 0 and <= 2 ? d.Budget * 0.004 : 0));
                weeks.Add(new WeekPoint(start.AddDays(7 * w), Math.Round(d.Budget * planned), Math.Round(ev), Math.Round(ac)));
            }
            t.Weeks[pid] = weeks;
            var last = weeks[^1]; double plannedNow = last.Pv / d.Budget, actualNow = last.Ev / d.Budget;

            // tasks (sequential): planned vs actual progress, with a stated cause when behind
            var tasks = new List<ProjTask>(); double cum = 0; int tid = 0;
            for (int i = 0; i < TaskNames.Length; i++)
            {
                double a = cum, b = cum + TaskWeights[i];
                double pPct = Math.Clamp((plannedNow - a) / (b - a), 0, 1) * 100, aPct = Math.Clamp((actualNow - a) / (b - a), 0, 1) * 100;
                var ts = start.AddDays(7.0 * d.Dur * a); var te = start.AddDays(7.0 * d.Dur * b);
                int slip = (int)Math.Round(Math.Max(0, pPct - aPct) / 100 * (te - ts).TotalDays);
                tasks.Add(new ProjTask(pid * 10 + (++tid), pid, TaskNames[i], ts, te, Math.Round(pPct), Math.Round(aPct), slip, slip >= 3 ? Causes[rnd.Next(Causes.Length)] : null));
                cum = b;
            }
            t.Tasks[pid] = tasks;

            // milestones: one at the end of each task, with a billing share and deliverables
            var owner = Users.First(x => x.Id == d.Pm).Name;
            var ms = new List<Milestone>(); double mc = 0;
            for (int i = 0; i < TaskNames.Length; i++)
            {
                mc += TaskWeights[i];
                ms.Add(new Milestone(pid * 10 + i + 1, pid, i + 1, MsNames[i], MsDesc[i], tasks[i].PlannedEnd, Math.Round(mc, 4), tasks[i].Id, owner, MsBilling[i], MsDeliverables[i].ToList()));
            }
            t.Milestones[pid] = ms;

            // risk register: three risks each, with impact in days and dollars
            var risks = new List<Risk>(); int rid = 0;
            foreach (var tpl in RiskTemplates.OrderBy(_ => rnd.Next()).Take(3))
                risks.Add(new Risk(pid * 10 + (++rid), pid, tpl.Title, tpl.P, (int)Math.Max(4, Math.Round(tpl.Days * Math.Clamp(d.Dur / 30.0, 0.6, 1.6))),
                    Rnd.To(d.Budget * tpl.CostPct, 100), tpl.Fix, "Open"));
            t.Risks[pid] = risks;
        }
    }
}
