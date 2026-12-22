using System.Text.Json;
using System.Text.RegularExpressions;
using Backend.Models;
using Backend.Services.Llm;
using Microsoft.Extensions.Options;

namespace Backend.Services;

public class ShipmentService(
    AnthropicExtractor anthropic,
    OpenAiExtractor openai,
    IOptions<LlmOptions> options,
    ILogger<ShipmentService> log)
{
    public const string Schema = """
    {"type":"object","properties":{
      "customer_name":{"type":"string","description":"person who is booking the shipment"},
      "company":{"type":"string","description":"customer's company / organisation"},
      "contact_phone":{"type":"string"},
      "contact_email":{"type":"string"},
      "origin_city":{"type":"string"},
      "origin_pincode":{"type":"string","description":"6-digit postal code of the pickup location"},
      "destination_city":{"type":"string"},
      "destination_pincode":{"type":"string","description":"6-digit postal code of the delivery location"},
      "commodity":{"type":"string","description":"what is being shipped"},
      "package_type":{"type":"string","description":"box, carton, pallet, drum, bag, crate, ..."},
      "package_count":{"type":"integer"},
      "weight_kg":{"type":"number","description":"TOTAL weight in kilograms (convert tonnes/quintals)"},
      "dimensions":{"type":"string","description":"e.g. 100x80x60 cm"},
      "hazardous":{"type":"boolean","description":"true only if the cargo is dangerous goods; false only if explicitly stated not hazardous"},
      "pickup_date":{"type":"string","description":"yyyy-MM-dd"},
      "vehicle_type":{"type":"string","description":"e.g. 20 ft container, Tata Ace, 32 ft truck"},
      "insurance_required":{"type":"boolean"},
      "evidence":{"type":"object","additionalProperties":{"type":"string"},"description":"for EVERY field you filled (same keys as the properties): the exact verbatim substring of the transcript it came from, copied character for character (e.g. weight_kg -> \"12 tons\")."},
      "inferred_fields":{"type":"array","items":{"type":"string"},"description":"keys of fields whose value was inferred or derived rather than literally stated (e.g. weight converted from tonnes, a date computed from \"tomorrow\", origin/destination deduced from order). Use the same field keys."}
    }}
    """;

    public async Task<ShipmentExtractResponse> ExtractAsync(string transcript, CancellationToken ct)
    {
        var o = options.Value;
        ShipmentData data;
        string mode;
        string? warning = null;
        var inferred = new List<string>();
        var evidence = new Dictionary<string, List<string>>();

        if (o.UseMockLlm || string.IsNullOrWhiteSpace(o.ApiKey))
        {
            data = ShipmentMockExtractor.Extract(transcript, inferred, evidence);
            mode = "mock";
            if (!o.UseMockLlm) warning = "No API key configured - used the offline rule-based extractor.";
        }
        else if (o.FastMode && Fill(transcript, inferred, evidence, out var rules))
        {
            data = rules;                                   // everything required was found: no need to wait for the LLM
            mode = "rules (instant)";
        }
        else
        {
            IStructuredExtractor ex = o.UsesOpenAiProtocol ? openai : anthropic;
            mode = o.Provider.ToLowerInvariant();
            try
            {
                var json = await ex.ExtractAsync(o.FastMode ? FastExtraction.Prompt(SystemPrompt() + Example) : SystemPrompt() + Example, "Conversation transcript:\n\n" + transcript,
                    "record_shipment", "Record the structured shipment booking details extracted from the conversation.", o.FastMode ? FastExtraction.Schema(Schema) : Schema, ct);
                data = JsonSerializer.Deserialize<ShipmentData>(json, LenientJson.Options) ?? new();
                if (System.Text.Json.Nodes.JsonNode.Parse(json)?["inferred_fields"] is System.Text.Json.Nodes.JsonArray arr)
                    inferred.AddRange(arr.Select(x => x?.ToString() ?? "").Where(x => x.Length > 0));
                EvidenceParser.Read(json, evidence);
                if (o.FastMode)
                {
                    // the rule results (with their evidence) stay; the LLM only fills the gaps
                    data = FastExtraction.Merge(ShipmentMockExtractor.Extract(transcript), data);
                    mode = "rules + " + mode;
                }
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogError(e, "LLM extraction failed; using mock extractor");
                inferred.Clear(); evidence.Clear();
                data = ShipmentMockExtractor.Extract(transcript, inferred, evidence);
                mode = "mock";
                warning = $"AI extraction failed ({e.Message}); used the offline extractor instead.";
            }
        }
        if (mode != "mock" && mode != "rules (instant)") AugmentInferred(data, transcript, inferred);
        return new ShipmentExtractResponse(data, MissingRequired(data), mode, warning, inferred.Distinct().ToList(), evidence);
    }

    /// <summary>Runs the rules; true when they found every required field. Evidence and inferred flags are kept either way.</summary>
    static bool Fill(string transcript, List<string> inferred, Dictionary<string, List<string>> evidence, out ShipmentData data)
    {
        data = ShipmentMockExtractor.Extract(transcript, inferred, evidence);
        var complete = MissingRequired(data).Count == 0;
        return complete;
    }

    const string Example = """


        WORKED EXAMPLE (different data - do not copy its values):
        Conversation:
        Customer: This is Priya Nair of Nair Exports, my number is 9123456780. We need to move 40 cartons of garments, around 850 kg, from Surat 395003 to Chennai 600001. It is not dangerous. Pickup on 2026-12-20, and we would like insurance.
        Output:
        {"customer_name":"Priya Nair","company":"Nair Exports","contact_phone":"9123456780","origin_city":"Surat","origin_pincode":"395003","destination_city":"Chennai","destination_pincode":"600001","commodity":"garments","package_type":"carton","package_count":40,"weight_kg":850,"hazardous":false,"pickup_date":"2026-12-20","insurance_required":true,"evidence":{"customer_name":"Priya Nair","company":"Nair Exports","contact_phone":"9123456780","origin_city":"Surat","origin_pincode":"395003","destination_city":"Chennai","destination_pincode":"600001","commodity":"garments","package_count":"40 cartons","weight_kg":"850 kg","hazardous":"not dangerous","pickup_date":"2026-12-20","insurance_required":"we would like insurance"},"inferred_fields":[]}
        Fill in EVERY field that the conversation states, exactly like the example. Omit any field that is not in the conversation - in particular never answer false for a yes/no field (hazardous, insurance_required) unless the conversation actually says so.
        """;

    static string SystemPrompt() => $"""
        You are a logistics booking assistant. Read a conversation between a customer and a freight/transport agent and call record_shipment with the structured shipment details.
        Rules:
        - Extract ONLY what is explicitly stated. Never guess or invent; omit any field that was not mentioned.
        - Pincodes are 6-digit Indian postal codes. weight_kg is the total weight in kilograms (convert tonnes x1000, quintals x100).
        - hazardous: true only if the cargo is dangerous/hazardous; false only if the customer says it is not; otherwise omit.
        - insurance_required: true/false only if stated.
        - pickup_date must be yyyy-MM-dd. Today is {DateTime.Today:yyyy-MM-dd} ({DateTime.Today:dddd}); resolve relative dates such as "tomorrow" or "next Monday" against it.
        - evidence: for every field you fill, quote the exact words from the transcript that support it (verbatim substring, keep original spelling and casing).
        - inferred_fields: list the key of every value you derived rather than read literally (a date computed from a relative phrase, weight converted to kg, origin/destination deduced from word order, hazardous deduced from a description). Leave out values that were stated outright.
        """;

    /// <summary>Deterministic safety net: a computed date or converted weight is "inferred" even if the model did not say so.</summary>
    static void AugmentInferred(ShipmentData d, string transcript, List<string> inf)
    {
        // a yes/no answer needs a mention in the conversation - models sometimes answer false for something never discussed
        if (d.InsuranceRequired != null && !Regex.IsMatch(transcript, "insur", RegexOptions.IgnoreCase)) d.InsuranceRequired = null;
        if (d.Hazardous != null && !Regex.IsMatch(transcript, @"hazard|danger|flammable|explosive|toxic|corrosive|radioactive|\bDG\b", RegexOptions.IgnoreCase)) d.Hazardous = null;
        if (string.IsNullOrWhiteSpace(d.PickupDate) || !transcript.Contains(d.PickupDate))
        {
            var ruleDate = ShipmentMockExtractor.Extract(transcript).PickupDate;   // deterministic date resolution wins over the model
            if (ruleDate != null) d.PickupDate = ruleDate;
            if (!string.IsNullOrWhiteSpace(d.PickupDate)) inf.Add("pickup_date");
        }
        if (d.WeightKg is double w)
        {
            var literal = Math.Round(w).ToString(System.Globalization.CultureInfo.InvariantCulture);
            if (!Regex.IsMatch(transcript.Replace(",", ""), $@"(?<![\d.]){literal}(?![\d])")) inf.Add("weight_kg");
        }
    }

    public static List<string> MissingRequired(ShipmentData d)
    {
        var m = new List<string>();
        void Need(string k, bool ok) { if (!ok) m.Add(k); }
        static bool Pin(string? p) => p != null && Regex.IsMatch(p.Trim(), @"^[1-9]\d{5}$");
        Need("customer_name", !string.IsNullOrWhiteSpace(d.CustomerName));
        Need("company", !string.IsNullOrWhiteSpace(d.Company));
        Need("contact_phone", d.ContactPhone != null && Regex.Replace(d.ContactPhone, @"\D", "").Length >= 10);
        Need("origin_city", !string.IsNullOrWhiteSpace(d.OriginCity));
        Need("origin_pincode", Pin(d.OriginPincode));
        Need("destination_city", !string.IsNullOrWhiteSpace(d.DestinationCity));
        Need("destination_pincode", Pin(d.DestinationPincode));
        Need("commodity", !string.IsNullOrWhiteSpace(d.Commodity));
        Need("package_count", d.PackageCount is > 0);
        Need("weight_kg", d.WeightKg is > 0);
        Need("hazardous", d.Hazardous is not null);
        Need("pickup_date", !string.IsNullOrWhiteSpace(d.PickupDate));
        return m;
    }
}

/// <summary>Offline rule-based shipment extractor (works without an API key).</summary>
public static class ShipmentMockExtractor
{
    static readonly string[] Cities =
    {
        "Navi Mumbai", "New Delhi", "Mumbai", "Delhi", "Bangalore", "Bengaluru", "Chennai", "Kolkata", "Hyderabad", "Pune", "Ahmedabad", "Surat",
        "Jaipur", "Lucknow", "Kanpur", "Nagpur", "Indore", "Bhopal", "Visakhapatnam", "Patna", "Vadodara", "Ludhiana", "Agra", "Nashik", "Faridabad",
        "Meerut", "Rajkot", "Varanasi", "Aurangabad", "Amritsar", "Ranchi", "Coimbatore", "Jabalpur", "Gwalior", "Vijayawada", "Jodhpur", "Madurai",
        "Raipur", "Kota", "Guwahati", "Chandigarh", "Mysore", "Gurgaon", "Gurugram", "Noida", "Ghaziabad", "Thane", "Kochi", "Cochin",
        "Thiruvananthapuram", "Bhubaneswar", "Dehradun", "Udaipur", "Salem", "Tirupur", "Hosur", "Vapi", "Bhiwandi", "Ambala", "Jamshedpur",
        "Cuttack", "Mangalore", "Hubli", "Goa", "Panipat", "Sonipat", "Mundra", "Kandla", "Tuticorin", "Sanand", "Pithampur", "Baddi", "Manesar",
    };

    static readonly string[] Commodities =
    {
        "auto parts", "spare parts", "machinery parts", "machinery", "medical equipment", "ceramic tiles", "tiles", "steel pipes", "steel coils", "steel", "textiles", "garments", "cotton",
        "fabric", "electronics", "electrical goods", "home appliances", "appliances", "furniture", "pharmaceuticals", "medicines", "chemicals", "paint", "cement", "rice", "wheat",
        "tea", "coffee", "fruits", "vegetables", "frozen food", "packaged food", "fmcg goods", "fmcg", "glass", "paper", "plastic granules", "plastic", "bricks", "toys", "books", "cables",
        "batteries", "tyres", "cosmetics", "handicrafts", "leather goods", "marble", "granite", "fertilizer", "bearings", "mobile phones", "laptops", "solar panels", "lubricants", "engine oil",
    };

    static readonly Dictionary<string, string> PackageTypes = new()
    {
        ["boxes"] = "box", ["box"] = "box", ["cartons"] = "carton", ["carton"] = "carton", ["pallets"] = "pallet", ["pallet"] = "pallet", ["drums"] = "drum", ["drum"] = "drum",
        ["bags"] = "bag", ["bag"] = "bag", ["crates"] = "crate", ["crate"] = "crate", ["bundles"] = "bundle", ["bundle"] = "bundle", ["rolls"] = "roll", ["roll"] = "roll",
        ["barrels"] = "barrel", ["barrel"] = "barrel", ["cases"] = "case", ["case"] = "case", ["sacks"] = "sack", ["sack"] = "sack", ["cans"] = "can", ["cartons"] = "carton",
        ["packages"] = "package", ["pieces"] = "piece", ["pcs"] = "piece", ["units"] = "unit",
    };

    record Line(string Speaker, string Text);

    public static ShipmentData Extract(string transcript, ICollection<string>? inferredOut = null, IDictionary<string, List<string>>? evidenceOut = null)
    {
        var ev = new Dictionary<string, List<string>>();
        void Ev(string field, string? snippet)
        {
            snippet = snippet?.Trim();
            if (string.IsNullOrEmpty(snippet)) return;
            if (!ev.TryGetValue(field, out var l)) ev[field] = l = new();
            if (!l.Contains(snippet, StringComparer.OrdinalIgnoreCase)) l.Add(snippet);
        }
        var inf = new HashSet<string>();
        var d = new ShipmentData();
        var lines = (transcript ?? "").Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0).Select(l =>
        {
            var m = Regex.Match(l, @"^(agent|executive|rep|operator|dispatcher|sales|support|customer|client|caller|shipper|me|user)\s*:\s*(.*)$", RegexOptions.IgnoreCase);
            if (!m.Success) return new Line("", l);
            var s = m.Groups[1].Value.ToLowerInvariant();
            return new Line(s is "customer" or "client" or "caller" or "shipper" or "user" or "me" ? "customer" : "agent", m.Groups[2].Value);
        }).ToList();
        var text = string.Join("\n", lines.Select(l => l.Text));
        var lower = text.ToLowerInvariant();
        var flat = Regex.Replace(text, @"\s+", " ");
        var flatLower = flat.ToLowerInvariant();

        // identity fields are taken from the customer's lines only (the agent also states a company name)
        var hasLabels = lines.Any(l => l.Speaker == "customer");
        var idText = hasLabels ? string.Join("\n", lines.Where(l => l.Speaker != "agent").Select(l => l.Text)) : text;
        var idFlat = Regex.Replace(idText, @"\s+", " ");

        // ---------- contact ----------
        var email = Regex.Match(idText, @"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}");
        if (email.Success) { d.ContactEmail = email.Value.ToLowerInvariant(); Ev("contact_email", email.Value); }

        var phone = Regex.Match(idText, @"(?<!\d)(\+?91[\s-]?)?([6-9]\d{4}[\s-]?\d{5})(?!\d)");
        if (phone.Success) { d.ContactPhone = (phone.Groups[1].Success ? "+91 " : "") + Regex.Replace(phone.Groups[2].Value, @"\D", ""); Ev("contact_phone", phone.Value); }

        // company: legal-suffix based first, then explicit cues
        var comp = Regex.Match(idFlat, @"\b((?:[A-Z][\w&.'\-]*\s+){1,4}(?:Pvt\.?\s*Ltd\.?|Private Limited|Ltd\.?|Limited|LLP|Inc\.?|Corp\.?|Industries|Traders|Enterprises|Logistics|Exports|Textiles|Pharma|Steels?|Motors|Foods|Chemicals|Engineering|Technologies|Co\.))");
        if (comp.Success) d.Company = CleanCompany(comp.Groups[1].Value);
        else
        {
            comp = Regex.Match(idFlat, @"(?:company(?: name)?(?: is|:)|work(?:ing)? (?:for|at|with)|represent(?:ing)?|calling from|speaking from|i'm from|i am from|from the company|our company is)\s+([A-Z][\w&.'\-]*(?:\s+[A-Z&][\w&.'\-]*){0,3})", RegexOptions.IgnoreCase);
            if (comp.Success && !Cities.Any(c => c.Equals(comp.Groups[1].Value.Trim(), StringComparison.OrdinalIgnoreCase)))
                d.Company = CleanCompany(comp.Groups[1].Value);
            else
            {
                comp = Regex.Match(idFlat, @"(?:this is|i'm|i am|my name is)\s+[A-Z][a-z]+(?:\s[A-Z][a-z]+)?\s+(?:from|at|of)\s+([A-Z][\w&.'\-]*(?:\s+[A-Z&][\w&.'\-]*){0,3})");
                if (comp.Success && !Cities.Any(c => c.Equals(comp.Groups[1].Value.Trim(), StringComparison.OrdinalIgnoreCase))) d.Company = CleanCompany(comp.Groups[1].Value);
            }
        }

        if (d.Company != null) Ev("company", comp.Groups[1].Value);

        // name
        var nm = Regex.Match(idFlat, @"(?i:my name is|my name's|name is|name:|this is|i am|i'm|speaking|myself|call me)\s+(?:mr\.?|mrs\.?|ms\.?|miss)?\s*([A-Z][a-zA-Z'\-]+(?:\s+[A-Z][a-zA-Z'\-]+)?)");
        if (nm.Success)
        {
            var stop = new HashSet<string> { "I", "From", "Calling", "At", "Looking", "Agent", "Customer", "Hello", "Hi" };
            var words = nm.Groups[1].Value.Split(' ').TakeWhile(w => !stop.Contains(w)).ToList();
            if (words.Count > 0 && !Cities.Contains(words[0], StringComparer.OrdinalIgnoreCase)) { d.CustomerName = string.Join(' ', words); Ev("customer_name", d.CustomerName); }
        }

        // ---------- route ----------
        var mentions = new List<(string City, int Index, int End)>();
        foreach (var c in Cities.OrderByDescending(c => c.Length))
            foreach (Match m in Regex.Matches(flat, $@"\b{Regex.Escape(c)}\b", RegexOptions.IgnoreCase))
                if (!mentions.Any(x => m.Index < x.End && m.Index + m.Length > x.Index)) mentions.Add((Canon(c), m.Index, m.Index + m.Length));
        mentions = mentions.OrderBy(x => x.Index).ToList();

        int? originIdx = null, destIdx = null;
        for (var i = 0; i < mentions.Count; i++)
        {
            var from = Math.Max(0, mentions[i].Index - 28);
            var before = flatLower[from..mentions[i].Index];
            var o = LastCue(before, @"\bfrom\b|origin|pick ?-?up|picking up|loading|\bex\b|starting|collect|located in|based in|situated in");
            var t = LastCue(before, @"\bto\b|destination|deliver|drop|unloading|consignee|going|towards|reach");
            if (o > t && originIdx is null) originIdx = i;
            else if (t > o && destIdx is null) destIdx = i;
        }
        var originByCue = originIdx is not null; var destByCue = destIdx is not null;
        if (originIdx is null && destIdx is null && mentions.Count >= 2) { originIdx = 0; destIdx = mentions.Count - 1; }
        else if (originIdx is null && destIdx is not null) originIdx = mentions.FindIndex(m => m.Index < mentions[destIdx.Value].Index) is var oi && oi >= 0 ? oi : null;
        else if (destIdx is null && originIdx is not null) { var di = mentions.FindIndex(m => m.Index > mentions[originIdx.Value].Index); destIdx = di >= 0 ? di : null; }

        if (originIdx is not null && !originByCue) inf.Add("origin_city");
        if (destIdx is not null && !destByCue) inf.Add("destination_city");

        string? PinAfter(int idx)
        {
            var m = mentions[idx];
            var end = idx + 1 < mentions.Count ? mentions[idx + 1].Index : flat.Length;
            end = Math.Min(end, m.End + 45);
            var seg = flat[m.End..Math.Max(m.End, end)];
            var stopAt = Regex.Match(seg, @"[.?!](?:\s|$)");
            if (stopAt.Success) seg = seg[..stopAt.Index];
            var p = Regex.Match(seg, @"(?<!\d)[1-9]\d{5}(?!\d)");
            return p.Success ? p.Value : null;
        }
        if (originIdx is int oIdx) { d.OriginCity = mentions[oIdx].City; d.OriginPincode = PinAfter(oIdx); Ev("origin_city", flat[mentions[oIdx].Index..mentions[oIdx].End]); }
        if (destIdx is int dIdx) { d.DestinationCity = mentions[dIdx].City; d.DestinationPincode = PinAfter(dIdx); Ev("destination_city", flat[mentions[dIdx].Index..mentions[dIdx].End]); }

        // unknown cities: "from X to Y"
        if (d.OriginCity is null || d.DestinationCity is null)
        {
            var r = Regex.Match(flat, @"\bfrom\s+([A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+)?)(?:[\s,(]+(?:pin(?:code)?\s*:?\s*)?(\d{6}))?[\s,)]*\bto\s+([A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+)?)(?:[\s,(]+(?:pin(?:code)?\s*:?\s*)?(\d{6}))?");
            if (r.Success)
            {
                d.OriginCity ??= r.Groups[1].Value; d.OriginPincode ??= r.Groups[2].Success ? r.Groups[2].Value : null;
                d.DestinationCity ??= r.Groups[3].Value; d.DestinationPincode ??= r.Groups[4].Success ? r.Groups[4].Value : null;
            }
        }
        // explicit "origin pincode ..." / "destination pin ..." and positional fallback
        d.OriginPincode ??= Regex.Match(flatLower, @"(?:origin|pick ?-?up|from)\s*(?:location\s*)?pin(?:code)?\D{0,12}(\d{6})") is { Success: true } op ? op.Groups[1].Value : null;
        d.DestinationPincode ??= Regex.Match(flatLower, @"(?:destination|delivery|drop|to)\s*(?:location\s*)?pin(?:code)?\D{0,12}(\d{6})") is { Success: true } dp ? dp.Groups[1].Value : null;
        var pins = Regex.Matches(flat, @"(?<!\d)[1-9]\d{5}(?!\d)").Select(m => m.Value).Distinct().ToList();
        var unused = pins.Where(p => p != d.OriginPincode && p != d.DestinationPincode).ToList();
        if (d.OriginPincode is null && d.DestinationPincode is null && unused.Count >= 2) { d.OriginPincode = unused[0]; d.DestinationPincode = unused[1]; inf.Add("origin_pincode"); inf.Add("destination_pincode"); }
        else if (d.OriginPincode is null && d.DestinationPincode is not null && unused.Count == 1) { d.OriginPincode = unused[0]; inf.Add("origin_pincode"); }
        else if (d.DestinationPincode is null && d.OriginPincode is not null && unused.Count == 1) { d.DestinationPincode = unused[0]; inf.Add("destination_pincode"); }
        Ev("origin_city", d.OriginCity); Ev("destination_city", d.DestinationCity);
        Ev("origin_pincode", d.OriginPincode); Ev("destination_pincode", d.DestinationPincode);

        // ---------- cargo ----------
        var ce = Regex.Match(flat, @"(?:commodity|goods|cargo|material|consignment|product)s?\s*(?:is|are|:|=)\s*(?:of\s+|about\s+)?([a-zA-Z][a-zA-Z \-]{2,35}?)(?=\s*(?:[.,;]|\bfrom\b|\bto\b|\bweigh|\bwhich\b|\bthat\b|\band\b|\bpacked\b|\d|$))", RegexOptions.IgnoreCase);
        if (ce.Success && !Regex.IsMatch(ce.Groups[1].Value, @"^(not|non|hazardous|dangerous|fragile|ready|safe)\b", RegexOptions.IgnoreCase)) d.Commodity = ce.Groups[1].Value.Trim().ToLowerInvariant();
        else
        {
            var cargoText = d.Company is null ? flatLower : flatLower.Replace(d.Company.ToLowerInvariant(), " ");
            var best = Commodities.Select(c => (C: c, I: Regex.Match(cargoText, $@"\b{Regex.Escape(c)}\b"))).Where(x => x.I.Success).OrderBy(x => x.I.Index).ThenByDescending(x => x.C.Length).FirstOrDefault();
            if (best.C != null) d.Commodity = best.C;
        }

        Ev("commodity", d.Commodity);
        var typeAlt = string.Join("|", PackageTypes.Keys.OrderByDescending(k => k.Length));
        var pk = Regex.Match(flatLower, $@"(?<![\d.])(\d{{1,5}})\s*(?:x\s*)?({typeAlt})\b");
        if (pk.Success)
        {
            d.PackageCount = int.Parse(pk.Groups[1].Value);
            var typ = PackageTypes[pk.Groups[2].Value];
            if (typ is not ("package" or "piece" or "unit")) d.PackageType = typ; else d.PackageType = typ == "package" ? null : typ;
            Ev("package_count", pk.Groups[1].Value); Ev("package_type", pk.Groups[2].Value);
        }
        else
        {
            var wordNums = new Dictionary<string, int> { ["one"] = 1, ["two"] = 2, ["three"] = 3, ["four"] = 4, ["five"] = 5, ["six"] = 6, ["seven"] = 7, ["eight"] = 8, ["nine"] = 9, ["ten"] = 10, ["twenty"] = 20, ["fifty"] = 50, ["hundred"] = 100 };
            var pw = Regex.Match(flatLower, $@"\b({string.Join("|", wordNums.Keys)})\s+({typeAlt})\b");
            if (pw.Success) { d.PackageCount = wordNums[pw.Groups[1].Value]; d.PackageType = PackageTypes[pw.Groups[2].Value]; Ev("package_count", pw.Groups[1].Value); Ev("package_type", pw.Groups[2].Value); }
            else
            {
                var pt = Regex.Match(flatLower, $@"\b({typeAlt})\b");
                if (pt.Success && PackageTypes[pt.Groups[1].Value] is var t2 && t2 is not ("package" or "piece" or "unit")) d.PackageType = t2;
            }
        }

        // weight (prefer the one next to "weigh/weight/total")
        var wm = Regex.Matches(flatLower, @"(?<![\d.])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(kgs?|kilograms?|kilos?|tons?|tonnes?|mt|quintals?)\b")
            .Select(m => (M: m, Ctx: flatLower[Math.Max(0, m.Index - 30)..m.Index])).ToList();
        var pick = wm.FirstOrDefault(x => Regex.IsMatch(x.Ctx, @"weigh|weight|total|about|approx|around|gross")).M ?? wm.FirstOrDefault().M;
        if (pick is { Success: true })
        {
            var val = double.Parse(pick.Groups[1].Value.Replace(",", ""), System.Globalization.CultureInfo.InvariantCulture);
            var unit = pick.Groups[2].Value;
            d.WeightKg = Math.Round(unit.StartsWith("ton") || unit == "mt" ? val * 1000 : unit.StartsWith("quintal") ? val * 100 : val, 2);
            if (!(unit.StartsWith("kg") || unit.StartsWith("kilo"))) inf.Add("weight_kg"); // converted to kg
            Ev("weight_kg", pick.Value);
        }

        var dim = Regex.Match(flatLower, @"(\d+(?:\.\d+)?)\s*(?:x|×|\*|by)\s*(\d+(?:\.\d+)?)\s*(?:x|×|\*|by)\s*(\d+(?:\.\d+)?)\s*(cm|mm|m|ft|feet|inches|inch|in)?\b");
        if (dim.Success) { d.Dimensions = $"{dim.Groups[1].Value}x{dim.Groups[2].Value}x{dim.Groups[3].Value}" + (dim.Groups[4].Success ? " " + dim.Groups[4].Value.Replace("feet", "ft") : ""); Ev("dimensions", dim.Value); }

        // hazardous / insurance: statements + yes/no answers to the agent's questions
        bool? haz = null, ins = null;
        if (Regex.IsMatch(flatLower, @"non[- ]?hazardous|not (?:a )?(?:hazardous|dangerous)|no (?:hazardous|dangerous)|nothing (?:hazardous|dangerous)|isn'?t (?:hazardous|dangerous)|is not (?:hazardous|dangerous)|not hazardous")) haz = false;
        else if (Regex.IsMatch(flatLower, @"\bhazardous\b|dangerous goods|flammable|explosive|corrosive|toxic|radioactive|\bdg cargo\b|un number|class [1-9]\b|compressed gas")) haz = Regex.IsMatch(flatLower, @"(?:is it|are they|is the cargo|is your cargo|any|does it contain)[^.?]{0,25}(?:hazardous|dangerous)") && !Regex.IsMatch(flatLower, @"(?:yes|it is|they are|it's)[^.?]{0,15}(?:hazardous|dangerous|flammable)") ? null : true;
        var hazByKeyword = haz == true;
        if (Regex.IsMatch(flatLower, @"(?:no|without|don'?t need|do not need|not need|not require\w*|skip)\s+(?:any\s+)?(?:transit\s+|cargo\s+|goods\s+)?insurance|insurance (?:is )?not (?:required|needed)|insurance (?:is )?(?:not|n't) (?:required|needed)")) ins = false;
        else if (Regex.IsMatch(flatLower, @"(?:need|want|require|add|take|opt for|with|include|yes to|please add|also)\s+(?:the\s+|a\s+)?(?:transit\s+|cargo\s+|goods\s+|full\s+)?insurance|insurance (?:is )?(?:required|needed|necessary)")) ins = true;

        var inlineH = Regex.Match(flatLower, @"(?:hazardous|dangerous)[^.?]{0,30}\?\s*(yes|yeah|yep|no|nope|nah)\b");
        if (inlineH.Success) haz ??= inlineH.Groups[1].Value.StartsWith("y");
        var inlineI = Regex.Match(flatLower, @"insurance[^.?]{0,30}\?\s*(yes|yeah|yep|no|nope|nah)\b");
        if (inlineI.Success) ins ??= inlineI.Groups[1].Value.StartsWith("y");
        for (var i = 0; i + 1 < lines.Count; i++)
        {
            var q = lines[i].Text.ToLowerInvariant();
            var a = lines[i + 1].Text.Trim().ToLowerInvariant();
            bool? yes = Regex.IsMatch(a, @"^(yes|yeah|yep|yup|sure|correct|please|of course|definitely|y)\b") ? true
                      : Regex.IsMatch(a, @"^(no|nope|nah|not|n)\b|^don'?t\b") ? false : null;
            if (yes is null || !q.Contains('?')) continue;
            if (Regex.IsMatch(q, @"hazardous|dangerous|flammable")) haz ??= yes;
            if (Regex.IsMatch(q, @"insurance")) ins ??= yes;
        }
        d.Hazardous = haz; d.InsuranceRequired = ins;
        if (haz == false) Ev("hazardous", Regex.Match(flatLower, @"non[- ]?hazardous|not (?:a )?(?:hazardous|dangerous)|no (?:hazardous|dangerous)|nothing (?:hazardous|dangerous)|isn'?t (?:hazardous|dangerous)|is not (?:hazardous|dangerous)").Value is { Length: > 0 } hn ? hn : Regex.Match(flatLower, @"hazardous|dangerous|flammable").Value);
        else if (haz == true) Ev("hazardous", Regex.Match(flatLower, @"\bhazardous\b|dangerous goods|flammable|explosive|corrosive|toxic|radioactive|compressed gas").Value);
        if (ins != null) Ev("insurance_required", Regex.Match(flatLower, @"(?:\w+\s+)?insurance").Value);
        if (haz == true && hazByKeyword) inf.Add("hazardous"); // deduced from a description (e.g. "flammable")

        // ---------- pickup / vehicle ----------
        var today = DateOnly.FromDateTime(DateTime.Today);
        foreach (var sentence in Regex.Split(flat, @"(?<=[.?!])\s+|\n"))
        {
            if (!Regex.IsMatch(sentence, @"pick ?-?up|pickup|ready|load(?:ing)?|dispatch|collect|schedule|by |on ", RegexOptions.IgnoreCase)) continue;
            var sl = sentence.ToLowerInvariant();
            if (Regex.Match(sl, @"\bin\s+(\d+|a|one|two|three|four|five|few)\s+days?") is { Success: true } rel)
            {
                var n = rel.Groups[1].Value;
                var num = int.TryParse(n, out var v) ? v : n switch { "a" or "one" => 1, "two" => 2, "three" => 3, "four" => 4, "five" => 5, _ => 3 };
                d.PickupDate = today.AddDays(num).ToString("yyyy-MM-dd"); inf.Add("pickup_date"); Ev("pickup_date", rel.Value); break;
            }
            if (sl.Contains("next week")) { d.PickupDate = today.AddDays(7).ToString("yyyy-MM-dd"); inf.Add("pickup_date"); Ev("pickup_date", "next week"); break; }
            if (TextParsing.ParseDate(sl) is DateOnly pd)
            {
                d.PickupDate = pd.ToString("yyyy-MM-dd"); Ev("pickup_date", TextParsing.DateToken(sl));
                if (!Regex.IsMatch(sl, @"\d{4}-\d{2}-\d{2}")) inf.Add("pickup_date");
                break;
            }
        }

        var veh = Regex.Match(flatLower, @"\b(\d{2}\s?(?:ft|feet|foot)\.?(?:\s+(?:container|truck|trailer|open|closed|body|lorry|reefer|flatbed|single axle|multi axle))?)");
        if (veh.Success) d.VehicleType = veh.Value.Replace("feet", "ft").Replace("foot", "ft").Replace("  ", " ").Trim();
        else
        {
            var v2 = Regex.Match(flatLower, @"\b(tata ace|chhota hathi|mini truck|tempo|pickup truck|eicher|canter|bolero pickup|open truck|closed truck|full truck ?load|ftl|ltl|flatbed|trailer|tanker|reefer|refrigerated (?:truck|vehicle)|container|lorry|truck|10 wheeler|12 wheeler|6 wheeler|14 wheeler)\b");
            if (v2.Success) d.VehicleType = v2.Value.ToUpperInvariant() is "FTL" or "LTL" ? v2.Value.ToUpperInvariant() : Title(v2.Value);
        }
        Ev("vehicle_type", d.VehicleType);
        if (inferredOut != null) foreach (var k in inf) inferredOut.Add(k);
        if (evidenceOut != null) foreach (var kv in ev) evidenceOut[kv.Key] = kv.Value;
        return d;
    }

    static int LastCue(string s, string pattern)
    {
        var last = -1;
        foreach (Match m in Regex.Matches(s, pattern)) last = m.Index;
        return last;
    }

    static string Canon(string c) => c switch { "Bangalore" => "Bengaluru", "Gurgaon" => "Gurugram", "Cochin" => "Kochi", "New Delhi" => "Delhi", _ => c };
    static string CleanCompany(string s) => Regex.Replace(Regex.Replace(s.Trim(), @"^(?:The|From|At|With|Of|And)\s+", "", RegexOptions.IgnoreCase), @"\s+", " ").TrimEnd('.', ',');
    static string Title(string s) => System.Globalization.CultureInfo.InvariantCulture.TextInfo.ToTitleCase(s);
}
