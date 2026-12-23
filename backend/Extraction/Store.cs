namespace Backend.Extraction;

/// <summary>In-memory demo store: runs, the accepted downstream records, the configuration and its history.</summary>
public class ExtractionStore
{
    readonly object _lock = new();
    readonly List<Run> _runs = new();
    readonly List<DownstreamRecord> _downstream = new();
    readonly List<ConfigChange> _history = new() { new(1, DateTime.Now, "system", "Initial configuration") };
    ExtractionConfig _config = new();
    int _run, _rec;
    public SemaphoreSlim SeedGate { get; } = new(1, 1);
    public bool Seeded { get; set; }

    public ExtractionConfig Config { get { lock (_lock) return _config; } }
    public List<ConfigChange> History { get { lock (_lock) return _history.ToList(); } }
    public List<Run> Runs(string domain) { lock (_lock) return _runs.Where(r => r.Domain == domain).OrderByDescending(r => r.Id).ToList(); }
    public Run? Find(int id) { lock (_lock) return _runs.FirstOrDefault(r => r.Id == id); }
    public List<DownstreamRecord> Downstream(string domain) { lock (_lock) return _downstream.Where(r => r.Domain == domain).OrderByDescending(r => r.Id).ToList(); }

    public void Add(Run run)
    {
        lock (_lock)
        {
            run.Id = ++_run;
            _runs.Add(run);
            if (run.Outcome == "Accepted") Post(run, "Automatic (passed all checks)");
        }
    }

    void Post(Run run, string by) => _downstream.Add(new(++_rec, run.Id, run.Domain, Schemas.For(run.Domain)!.Destination,
        run.Fields.Where(f => !string.IsNullOrWhiteSpace(f.Value)).ToDictionary(f => f.Name, f => f.Value!), by, DateTime.Now));

    /// <summary>A reviewer's values go through the same gate. Returns the remaining problems; empty means posted.</summary>
    public List<Issue> Approve(Run run, Dictionary<string, string> values, string by, string note)
    {
        lock (_lock)
        {
            if (run.ReviewStatus != "Open") return new() { new("", "error", "This item is already closed") };
            var schema = Schemas.For(run.Domain)!;
            var checkedFields = schema.Fields.Select(d => new ExtractedField
            {
                Name = d.Name, Label = d.Label, Required = d.Required, Confidence = 1, Status = "Extracted",
                Value = values.TryGetValue(d.Name, out var v) ? v?.Trim() : null
            }).ToList();
            var issues = Validator.Check(schema, checkedFields, DateTime.Today, 0);
            if (issues.Count > 0) return issues;
            foreach (var f in checkedFields.Where(f => f.Status == "Extracted")) f.Status = "Verified";
            run.Fields = checkedFields;
            run.ReviewStatus = "Approved"; run.ReviewedBy = by; run.ReviewedAt = DateTime.Now; run.ReviewNote = note;
            Post(run, by);
            return issues;
        }
    }

    public bool Reject(Run run, string by, string note)
    {
        lock (_lock)
        {
            if (run.ReviewStatus != "Open") return false;
            run.ReviewStatus = "Rejected"; run.ReviewedBy = by; run.ReviewedAt = DateTime.Now; run.ReviewNote = note;
            return true;
        }
    }

    public ExtractionConfig Update(ExtractionConfig next, string by)
    {
        lock (_lock)
        {
            var changes = new List<string>();
            if (next.Provider != _config.Provider) changes.Add($"provider {_config.Provider} -> {next.Provider}");
            if (next.MaxAttempts != _config.MaxAttempts) changes.Add($"max attempts {_config.MaxAttempts} -> {next.MaxAttempts}");
            if (next.TimeoutMs != _config.TimeoutMs) changes.Add($"timeout {_config.TimeoutMs} -> {next.TimeoutMs} ms");
            if (Math.Abs(next.MinConfidence - _config.MinConfidence) > 0.0001) changes.Add($"minimum confidence {_config.MinConfidence:P0} -> {next.MinConfidence:P0}");
            if (changes.Count == 0) return _config;
            next.Version = _config.Version + 1;
            _config = next;
            _history.Insert(0, new(next.Version, DateTime.Now, by, string.Join(", ", changes)));
            return _config;
        }
    }

    public void Reset()
    {
        lock (_lock) { _runs.Clear(); _downstream.Clear(); _run = 0; _rec = 0; Seeded = false; }
    }
}
