"""Evidence -> computed figures -> recommendation -> claim gate. Standard library only."""
import csv, hashlib, io, json, re
from decimal import Decimal as D, ROUND_HALF_UP
from pathlib import Path

ROOT = Path(__file__).parent / "evidence"
METRICS = {  # key: (label, unit, formula, evidence it depends on)
    "drug_cost": ("drug cost", "$", "sum(AWP x (1 - discount)) over generic, brand, specialty", ["EV-01", "EV-02"]),
    "fees": ("fees", "$", "total scripts x (dispensing fee + admin fee)", ["EV-01", "EV-02"]),
    "rebates": ("rebates", "$", "brand scripts x brand rebate + specialty scripts x specialty rebate", ["EV-01", "EV-02"]),
    "net_cost": ("net cost", "$", "drug cost + fees - rebates", ["EV-01", "EV-02"]),
    "savings": ("savings", "$", "incumbent net cost - supplier net cost", ["EV-01", "EV-02", "EV-04"]),
    "access": ("network access", "%", "members in access / members total x 100", ["EV-03"]),
    "accuracy": ("claims accuracy", "%", "accurate claims / audited claims x 100", ["EV-03"]),
}

class EvidenceError(Exception):
    pass

def load(tamper=None):
    """Read each source once; the bytes that are hashed are the bytes that are used."""
    out = {}
    for ev, m in json.loads((ROOT / "manifest.json").read_text()).items():
        path = ROOT / m["file"]
        raw = path.read_bytes() if path.is_file() else None
        if raw is not None and ev == tamper:
            raw += b"\n# altered"  # in-memory demo only; the file is untouched
        digest = hashlib.sha256(raw).hexdigest() if raw is not None else None
        status = ("missing" if raw is None else "unauthorised" if not m["authorised"]
                  else "tampered" if digest != m["sha256"] else "verified")
        out[ev] = {**m, "id": ev, "actual_sha256": digest, "status": status,
                   "text": raw.decode() if raw is not None else ""}
    return out

def _require(evidence, ev):
    e = evidence.get(ev)
    if not e or e["status"] != "verified":
        raise EvidenceError(f"{ev} is {e['status'] if e else 'unknown'}; recommendation withheld")
    return e["text"]

def _rows(text, key):
    return {r[key]: r for r in csv.DictReader(io.StringIO(text))}

def compute(evidence):
    mix = _rows(_require(evidence, "EV-01"), "category")
    quotes = _rows(_require(evidence, "EV-02"), "supplier")
    service = _rows(_require(evidence, "EV-03"), "supplier")
    policy = json.loads(_require(evidence, "EV-04"))
    scripts = sum(D(r["scripts"]) for r in mix.values())
    v = {}
    for s, q in quotes.items():
        a = service[s]
        drug = sum(D(r["awp_total"]) * (1 - D(q[c + "_discount"])) for c, r in mix.items())
        fees = scripts * (D(q["dispensing_fee"]) + D(q["admin_fee"]))
        rebates = sum(D(mix[c]["scripts"]) * D(q[c + "_rebate"]) for c in ("brand", "specialty"))
        v[s] = {"drug_cost": drug, "fees": fees, "rebates": rebates, "net_cost": drug + fees - rebates,
                "access": D(a["members_in_access"]) / D(a["members_total"]) * 100,
                "accuracy": D(a["claims_accurate"]) / D(a["claims_audited"]) * 100}
    base = v[policy["incumbent"]]["net_cost"]
    for m in v.values():
        m["savings"] = base - m["net_cost"]
    return v, policy

def fmt(value, unit):
    if unit == "%":
        return f"{value.quantize(D('0.01'), ROUND_HALF_UP)}%"
    n = value.quantize(D(1), ROUND_HALF_UP)
    return f"{'-' if n < 0 else ''}${abs(n):,}"

def select(values, policy):
    failures = {}
    for s, m in values.items():
        failures[s] = [f"{METRICS[k][0]} {fmt(m[k], '%')} is below the {policy[p]}% minimum"
                       for k, p in (("access", "min_access_pct"), ("accuracy", "min_accuracy_pct")) if m[k] < D(policy[p])]
    ok = [s for s in values if not failures[s]]
    return (min(ok, key=lambda s: values[s]["net_cost"]) if ok else None), failures

def check(claim, evidence, values):
    """Fail closed: the WHOLE sentence must be a checkable assertion with resolvable citations."""
    def no(reason):
        return {"claim": claim, "accepted": False, "reason": reason}
    cites = re.findall(r"\[(EV-\d+)\]", claim)
    text = re.sub(r"\s*\[EV-\d+\]", "", claim).strip().rstrip(".")
    if not cites:
        return no("No evidence cited")
    for ev in cites:
        if ev not in evidence:
            return no(f"{ev} does not resolve to any source")
        if evidence[ev]["status"] != "verified":
            return no(f"{ev} is {evidence[ev]['status']}")
    names = "|".join(map(re.escape, values))
    labels = {m[0]: k for k, m in METRICS.items()}
    metric = "|".join(map(re.escape, labels))
    rank = re.fullmatch(rf"({names}) has the (lowest|highest) ({metric})", text, re.I)
    exact = re.fullmatch(rf"({names}) ({metric}) is (-?\$?[\d,]+(?:\.\d+)?%?)", text, re.I)
    if not rank and not exact:
        return no("Not a checkable claim: no computed figure supports this statement")
    hit = rank or exact
    supplier = next(s for s in values if s.lower() == hit[1].lower())
    key = labels[(rank[3] if rank else exact[2]).lower()]
    label, unit, _, needed = METRICS[key]
    missing = [e for e in needed if e not in cites]
    if missing:
        return no(f"Cited evidence does not cover {label}; also needs {', '.join(missing)}")
    actual = values[supplier][key]
    if rank:
        best = (min if rank[2].lower() == "lowest" else max)(m[key] for m in values.values())
        if actual != best:
            winner = next(s for s in values if values[s][key] == best)
            return no(f"Contradicted by code: {winner} has the {rank[2].lower()} {label}")
        template = f"{supplier} has the {rank[2].lower()} {label}"
    else:
        if exact[3] != fmt(actual, unit):
            return no(f"Number mismatch: code computes {fmt(actual, unit)}, claim says {exact[3]}")
        template = f"{supplier} {label} is {{{{figure}}}}"
    return {"claim": claim, "accepted": True, "reason": "Evidence resolves and code agrees", "template": template,
            "figure": {"id": f"{supplier}.{key}", "display": fmt(actual, unit)}, "citations": cites}

def draft(values, pick):
    """Scripted stand-in for an LLM draft, deliberately including bad claims. Swap in a model here."""
    m = values[pick]
    return [
        f"{pick} net cost is {fmt(m['net_cost'], '$')} [EV-01] [EV-02]",
        f"{pick} savings is {fmt(m['savings'], '$')} [EV-01] [EV-02] [EV-04]",
        f"{pick} network access is {fmt(m['access'], '%')} [EV-03]",
        f"{pick} has the highest claims accuracy [EV-03]",
        f"{pick} savings is $9,999,999 [EV-01] [EV-02] [EV-04]",
        "Atlas PBM has the highest network access [EV-05]",
        f"{pick} will improve patient outcomes [EV-03]",
        f"{pick} net cost is {fmt(m['net_cost'], '$')} [EV-99]",
    ]

def report(tamper=None):
    evidence = load(tamper)
    result = {"evidence": list(evidence.values()), "error": None}
    try:
        values, policy = compute(evidence)
    except EvidenceError as e:
        return {**result, "error": str(e)}
    pick, failures = select(values, policy)
    figures = [{"id": f"{s}.{k}", "supplier": s, "metric": k, "label": METRICS[k][0], "value": str(m[k]),
                "display": fmt(m[k], METRICS[k][1]), "formula": METRICS[k][2], "evidence": METRICS[k][3]}
               for s, m in values.items() for k in METRICS]
    return {**result, "recommendation": pick, "failures": failures, "policy": policy, "figures": figures,
            "claims": [check(c, evidence, values) for c in draft(values, pick)] if pick else []}
