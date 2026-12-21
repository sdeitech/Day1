using System.ComponentModel;
using Microsoft.SemanticKernel;
using RagAgent.Services;
using static RagAgent.Plugins.ToolHelpers;

namespace RagAgent.Plugins;

/// <summary>
/// Enterprise archive (ESS) tools. Same rule as the patient tools: access is checked in code first.
/// </summary>
public sealed class ProjectArchivePlugin
{
    private readonly DataStore _store;
    private readonly UserContext _user;
    private readonly AuditLog _audit;

    public ProjectArchivePlugin(DataStore store, UserContext user, AuditLog audit)
    {
        _store = store;
        _user = user;
        _audit = audit;
    }

    [KernelFunction("list_my_projects")]
    [Description("Lists the projects the current user is authorized to see (ID and name). Use this to map a project name to a project ID.")]
    public string ListMyProjects()
    {
        var projects = _store.ProjectDocuments
            .Where(d => _user.CanAccessProject(d.ProjectId))
            .Select(d => $"{d.ProjectId} - {d.ProjectName}")
            .Distinct()
            .OrderBy(x => x)
            .ToList();

        _audit.Record(_user.Current, "list_my_projects", "-", allowed: true);
        return projects.Count == 0
            ? "The current user does not have access to any projects."
            : "Projects you are authorized to see:\n" + string.Join("\n", projects);
    }

    [KernelFunction("search_project_archive")]
    [Description("Searches project documents (charters, decision logs, change requests, status updates, meeting notes) for a topic. If projectId is empty, searches across every project the user may see.")]
    public string SearchProjectArchive(
        [Description("What to look for, for example 'go-live date', 'database decision'")] string query,
        [Description("Optional project ID, for example PRJ-ATLAS. Leave empty to search all permitted projects.")] string? projectId = null,
        [Description("Optional start date, yyyy-MM-dd")] string? fromDate = null,
        [Description("Optional end date, yyyy-MM-dd")] string? toDate = null)
    {
        IEnumerable<Models.ProjectDocument> docs;

        if (!string.IsNullOrWhiteSpace(projectId))
        {
            if (!_user.CanAccessProject(projectId))
            {
                _audit.Record(_user.Current, "search_project_archive", projectId, allowed: false);
                return $"{AccessDenied}: {_user.Current.Name} is not authorized to view project '{projectId}'.";
            }
            docs = _store.ProjectDocuments.Where(d => d.ProjectId.Equals(projectId.Trim(), StringComparison.OrdinalIgnoreCase));
        }
        else
        {
            // Security filter: only documents from projects this user is allowed to see.
            docs = _store.ProjectDocuments.Where(d => _user.CanAccessProject(d.ProjectId));
        }

        _audit.Record(_user.Current, "search_project_archive", projectId ?? "(all permitted)", allowed: true);
        var hits = KeywordSearch.Search(FilterByDate(docs, fromDate, toDate), query, top: 6).Select(h => h.Doc);
        return Format(hits, $"Archive search results for '{query}'");
    }

    [KernelFunction("get_project_documents")]
    [Description("Returns ALL documents for one project in date order, optionally filtered by type and date range. Use this for a project timeline or 'what changed over time'.")]
    public string GetProjectDocuments(
        [Description("Project ID, for example PRJ-ATLAS")] string projectId,
        [Description("Optional document type: Project Charter, Decision Log, Change Request, Status Update, Meeting Notes")] string? documentType = null,
        [Description("Optional start date, yyyy-MM-dd")] string? fromDate = null,
        [Description("Optional end date, yyyy-MM-dd")] string? toDate = null)
    {
        if (!_user.CanAccessProject(projectId))
        {
            _audit.Record(_user.Current, "get_project_documents", projectId, allowed: false);
            return $"{AccessDenied}: {_user.Current.Name} is not authorized to view project '{projectId}'.";
        }

        _audit.Record(_user.Current, "get_project_documents", projectId, allowed: true);
        var docs = _store.ProjectDocuments.Where(d => d.ProjectId.Equals(projectId.Trim(), StringComparison.OrdinalIgnoreCase));
        docs = FilterByDate(FilterByType(docs, documentType), fromDate, toDate).OrderBy(d => d.Date);
        return Format(docs, $"Documents for project {projectId}");
    }
}
