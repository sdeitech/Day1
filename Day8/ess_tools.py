"""
ESS - Supplier Evaluation tools. Pure Python: every number, status and rejection reason is computed here.
The LLM only decides which tool to call next and explains what the tools return.

Workflow:  extract_vendor_quotations -> validate_vendor_requirements -> calculate_total_cost_of_ownership
           -> identify_vendor_risks -> generate_final_recommendation
"""

import json
import operator
import re
from pathlib import Path

import pandas as pd
from pypdf import PdfReader

DATA = Path(__file__).parent / "data" / "ess"
state = {}  # results of earlier steps in this session

# Each field and the labels vendors use for it. Extraction maps every quotation to this one schema.
FIELDS = {
    "vendor": ["vendor", "vendor name"],
    "quote_ref": ["quotation ref", "quote ref", "quote no"],
    "model": ["product model", "model"],
    "unit_price": ["unit price", "price per unit (inr)", "price per unit"],
    "bulk_discount_pct": ["bulk discount", "volume discount", "discount"],
    "quantity_offered": ["quantity offered", "units available"],
    "processor": ["processor", "cpu"],
    "ram_gb": ["ram", "memory"],
    "storage_gb": ["storage", "disk"],
    "warranty_years": ["warranty", "standard warranty"],
    "extended_support_per_unit": ["extended support", "extended support cost"],
    "maintenance_per_unit_year": ["annual maintenance", "amc per unit per year"],
    "other_charges_per_unit": ["installation & logistics", "shipping", "other charges"],
    "delivery_days": ["delivery", "lead time"],
    "payment_terms": ["payment terms", "payment"],
    "sla_response_hours": ["sla response", "support response time"],
    "replacement_policy": ["replacement policy", "replacement"],
}
# Fields a quotation must state. Missing ones are reported and need clarification.
REQUIRED_FIELDS = ["unit_price", "bulk_discount_pct", "quantity_offered", "ram_gb", "storage_gb", "warranty_years",
                   "extended_support_per_unit", "maintenance_per_unit_year", "delivery_days", "payment_terms",
                   "sla_response_hours", "replacement_policy"]
OPS = {">=": operator.ge, "<=": operator.le, "==": operator.eq, ">": operator.gt, "<": operator.lt}


def crore(value):
    """Indian money format for reports: 570400000 -> 'INR 57.04 crore'."""
    return f"INR {value / 1e7:,.2f} crore"


def load_requirements():
    return json.loads((DATA / "requirements.json").read_text())


# ---------- Step 1: read the quotation files ----------
def _read_pairs(path):
    """Return (label, value) pairs from a PDF, Excel or CSV quotation."""
    if path.suffix == ".pdf":
        text = "\n".join(page.extract_text() for page in PdfReader(path).pages)
        return [tuple(p.strip() for p in line.split(":", 1)) for line in text.splitlines() if ":" in line]
    frame = pd.read_excel(path) if path.suffix == ".xlsx" else pd.read_csv(path)
    return [(str(a).strip(), str(b).strip()) for a, b in frame.iloc[:, :2].itertuples(index=False)]


def _number(text):
    match = re.search(r"\d[\d,]*(?:\.\d+)?", text)
    return float(match[0].replace(",", "")) if match else None


def _parse(field, raw):
    """Turn the vendor's wording into a value. 'Included' means no extra cost."""
    low = raw.lower()
    if field in ("extended_support_per_unit", "maintenance_per_unit_year", "other_charges_per_unit") \
            and "included" in low:
        return 0.0
    if field == "storage_gb":
        size = _number(raw)
        return size * 1024 if size and re.search(r"\btb\b", low) else size
    if field == "payment_terms":
        return 0.0 if "advance" in low else _number(raw)  # days of credit; advance payment = 0 days
    if field in ("vendor", "quote_ref", "model", "processor", "replacement_policy"):
        return None if low in ("not specified", "nan", "") else raw
    return _number(raw)


def extract_vendor_quotations():
    """Read every quotation file, map it to one schema and keep the source line as evidence."""
    vendors, evidence = [], {}
    for path in sorted((DATA / "quotations").iterdir()):
        record, proof = {"source_file": path.name}, {}
        for label, raw in _read_pairs(path):
            for field, aliases in FIELDS.items():
                if label.lower() in aliases and field not in record:
                    record[field] = _parse(field, raw)
                    proof[field] = f'{path.name}: "{label}: {raw}"'
                    if field == "storage_gb":
                        record["storage_type"] = "SSD" if "ssd" in raw.lower() else "HDD"
                        proof["storage_type"] = proof[field]
        record.setdefault("other_charges_per_unit", 0.0)  # nothing stated = no extra charge in the quote
        record["missing_fields"] = [f for f in REQUIRED_FIELDS if record.get(f) is None]
        vendors.append(record)
        evidence[record["vendor"]] = proof

    history = pd.read_csv(DATA / "vendor_history.csv").set_index("vendor")
    frame = pd.DataFrame(vendors).set_index("vendor")
    frame = frame.join(history, how="left")
    state.update(quotes=frame, evidence=evidence, history=history, requirements=load_requirements())
    for name in frame.index:
        if pd.notna(frame.at[name, "on_time_delivery_pct"]):
            state["evidence"][name]["on_time_delivery_pct"] = (
                f'vendor_history.csv: {int(frame.at[name, "past_orders"])} past orders, '
                f'{frame.at[name, "on_time_delivery_pct"]:g}% delivered on time')

    req = state["requirements"]
    return {
        "requirement": f'{req["quantity"]:,} x {req["product"]}, {req["ownership_years"]}-year ownership',
        "quotations_read": len(frame),
        "files_by_format": pd.Series([p.split(".")[-1].upper() for p in frame.source_file]).value_counts().to_dict(),
        "vendors": list(frame.index),
        "missing_information": {v: m for v, m in frame.missing_fields.items() if m},
        "vendors_without_history": [v for v in frame.index if pd.isna(frame.at[v, "on_time_delivery_pct"])],
        "extra_charges_found": {v: f"INR {c:,.0f} per unit ({state['evidence'][v]['other_charges_per_unit']})"
                                for v, c in frame.other_charges_per_unit.items() if c},
    }


# ---------- Step 2: configured mandatory rules ----------
def validate_vendor_requirements(vendor="all"):
    """Apply every rule in requirements.json. Each failure carries the quotation line as evidence."""
    quotes, req = state["quotes"], state["requirements"]
    results = {}
    for name, row in quotes.iterrows():
        failures = []
        for rule in req["mandatory_rules"]:
            value = row.get(rule["field"])
            need = f'{rule["op"]} {rule["value"]} {rule["unit"]}'.strip()
            if value is None or (isinstance(value, float) and pd.isna(value)):
                if rule["if_missing"] != "ignore":
                    failures.append({"rule": rule["label"], "field": rule["field"], "required": need, "offered": "not stated",
                                     "result": rule["if_missing"],
                                     "evidence": f'{row.source_file}: no "{rule["label"]}" in the quotation'})
            elif not OPS[rule["op"]](value, rule["value"]):
                shown = f'{value:g} {_unit(rule["unit"], value)}'.strip() if isinstance(value, float) else str(value)
                failures.append({"rule": rule["label"], "field": rule["field"], "required": need, "offered": shown,
                                 "result": rule["on_fail"],
                                 "evidence": state["evidence"][name].get(rule["field"], row.source_file)})
        if any(f["result"] == "reject" for f in failures):
            status = "Rejected"
        elif failures or row.missing_fields:
            status = "Requires Clarification"
        else:
            status = "Eligible"
        results[name] = {"status": status, "failed_rules": failures,
                         "missing_fields": row.missing_fields}
    state["validation"] = results
    if vendor != "all":
        name = _vendor_name(vendor)
        return {name: results[name]}
    summary = {s: [v for v, r in results.items() if r["status"] == s]
               for s in ("Eligible", "Requires Clarification", "Rejected")}
    return {"rules_applied": [f'{r["label"]} {r["op"]} {r["value"]} {r["unit"]} -> {r["on_fail"]}'.strip()
                              for r in req["mandatory_rules"]],
            "summary": summary,
            "reasons": {v: [f'{f["rule"]}: required {f["required"]}, offered {f["offered"]} '
                            f'[{f["evidence"]}]' for f in r["failed_rules"]]
                           + [f"Missing in quotation: {m}" for m in r["missing_fields"]
                              if m not in {f["field"] for f in r["failed_rules"]}]
                        for v, r in results.items() if r["status"] != "Eligible"}}


def _unit(unit, value):
    return unit[:-1] if unit in ("years", "days", "hours") and value == 1 else unit


def _vendor_name(text):
    text = text.strip().lower().replace("vendor", "").strip()
    for name in state["quotes"].index:
        if name.lower().replace("vendor", "").strip() == text:
            return name
    raise ValueError(f"Unknown vendor '{text}'. Known: {', '.join(state['quotes'].index)}")


# ---------- Step 3: deterministic cost ----------
def calculate_total_cost_of_ownership():
    """TCO = product cost - discount + extended support + maintenance x years + other charges."""
    quotes, req = state["quotes"], state["requirements"]
    qty, years = req["quantity"], req["ownership_years"]
    rows = []
    for name, q in quotes.iterrows():
        product = q.unit_price * qty
        discount = product * q.bulk_discount_pct / 100
        extended = (q.extended_support_per_unit or 0) * qty
        maintenance = (q.maintenance_per_unit_year or 0) * qty * years
        other = (q.other_charges_per_unit or 0) * qty
        rows.append({"vendor": name, "unit_price": q.unit_price, "discount_pct": q.bulk_discount_pct,
                     "product_cost": product, "discount": discount, "procurement_cost": product - discount,
                     "extended_support": extended, "maintenance": maintenance, "other_charges": other,
                     "tco": product - discount + extended + maintenance + other,
                     "status": state.get("validation", {}).get(name, {}).get("status", "not validated")})
    tco = pd.DataFrame(rows).set_index("vendor").sort_values("tco")
    tco["tco_per_unit"] = tco.tco / qty
    tco["tco_rank"] = range(1, len(tco) + 1)
    state["tco"] = tco
    cheapest_unit = tco.unit_price.idxmin()
    return {
        "formula": f"TCO = unit price x {qty:,} - bulk discount + extended support x {qty:,} "
                   f"+ annual maintenance x {qty:,} x {years} years + other charges x {qty:,}",
        "ranked_by_tco": [{"vendor": v, "status": r.status, "tco": crore(r.tco),
                           "procurement_cost": crore(r.procurement_cost), "tco_per_unit": f"INR {r.tco_per_unit:,.0f}",
                           "unit_price": f"INR {r.unit_price:,.0f}"} for v, r in tco.iterrows()],
        "lowest_unit_price": f"{cheapest_unit} (INR {tco.at[cheapest_unit, 'unit_price']:,.0f}), "
                             f"TCO rank {tco.at[cheapest_unit, 'tco_rank']}",
    }


# ---------- Step 4: commercial and technical risks (flags only, never rejections) ----------
def identify_vendor_risks():
    quotes, tco, limits = state["quotes"], state["tco"], state["requirements"]["risk_thresholds"]
    median = quotes.unit_price.median()
    risks = {}
    for name, q in quotes.iterrows():
        flags = []
        deviation = (q.unit_price - median) / median * 100
        if abs(deviation) > limits["price_deviation_pct"]:
            flags.append(f"Unit price {'below' if deviation < 0 else 'above'} the median of all quotes "
                         f"(INR {median:,.0f}) by {abs(deviation):.1f}%"
                         + (": confirm specification and that nothing is excluded" if deviation < 0 else ""))
        if q.other_charges_per_unit:
            flags.append(f"Hidden cost: INR {q.other_charges_per_unit:,.0f} per unit billed separately, "
                         f"{crore(q.other_charges_per_unit * state['requirements']['quantity'])} in total "
                         f"[{state['evidence'][name]['other_charges_per_unit']}]")
        if pd.isna(q.on_time_delivery_pct):
            flags.append("New vendor: no purchase history to check delivery or quality")
        else:
            if q.on_time_delivery_pct < 85:
                flags.append(f"Poor delivery history: {q.on_time_delivery_pct:g}% on time over "
                             f"{int(q.past_orders)} orders")
            if q.defect_rate_pct > limits["max_defect_rate_pct"]:
                flags.append(f"Defect rate {q.defect_rate_pct:g}% is above the {limits['max_defect_rate_pct']:g}% limit")
        if q.payment_terms is not None and q.payment_terms < limits["min_payment_terms_days"]:
            flags.append(f"Payment terms: {state['evidence'][name]['payment_terms']} (cash-flow risk)")
        if q.sla_response_hours is None:
            flags.append("SLA response time not stated")
        elif q.sla_response_hours > 24:
            flags.append(f"Slow support: {q.sla_response_hours:g}-hour response")
        if q.replacement_policy is None or "no replacement" in str(q.replacement_policy).lower():
            flags.append(f"Weak replacement policy: {q.replacement_policy or 'not specified'}")
        if q.warranty_years is not None and q.warranty_years < state["requirements"]["ownership_years"]:
            flags.append(f"Warranty {q.warranty_years:g} {_unit('years', q.warranty_years)} covers less than the "
                         f"{state['requirements']['ownership_years']}-year ownership period")
        risks[name] = flags
    state["risks"] = risks
    level = {v: "High" if len(f) >= 3 else "Medium" if len(f) == 2 else "Low" for v, f in risks.items()}
    state["risk_level"] = level
    return {"median_unit_price": f"INR {median:,.0f}",
            "risks": {v: {"level": level[v], "flags": f} for v, f in risks.items() if f},
            "no_risks_found": [v for v, f in risks.items() if not f]}


# ---------- Step 5: recommendation and comparison report ----------
def generate_final_recommendation():
    """Lowest TCO among Eligible vendors wins; risk level breaks ties. Needs steps 1-4."""
    tco, validation, risks, level = state["tco"], state["validation"], state["risks"], state["risk_level"]
    tco["status"] = [validation[v]["status"] for v in tco.index]
    eligible = tco[tco.status == "Eligible"].copy()
    if eligible.empty:
        return {"recommended_vendor": None, "reason": "No vendor meets every mandatory rule. "
                "Ask the 'Requires Clarification' vendors for the missing details."}
    eligible["risk_order"] = [{"Low": 0, "Medium": 1, "High": 2}[level[v]] for v in eligible.index]
    eligible = eligible.sort_values(["tco", "risk_order"])
    best, runner = eligible.index[0], (eligible.index[1] if len(eligible) > 1 else None)
    b = tco.loc[best]
    clarify = tco[tco.status == "Requires Clarification"]
    cheaper_pending = [v for v in clarify.index if clarify.at[v, "tco"] < b.tco]
    state["recommended"] = best
    return {
        "recommended_vendor": best,
        "decision_rule": "Lowest 5-year TCO among vendors that pass every mandatory rule; risk level breaks ties",
        "procurement_cost": crore(b.procurement_cost),
        "tco": crore(b.tco),
        "savings_vs_next_eligible": (f"{crore(tco.at[runner, 'tco'] - b.tco)} vs {runner} "
                                     f"(TCO {crore(tco.at[runner, 'tco'])})") if runner else None,
        "savings_vs_average_eligible": crore(eligible.tco.mean() - b.tco),
        "technical_compliance": "Meets all configured mandatory rules",
        "warranty_and_support": {v: f"warranty {state['quotes'].at[v, 'warranty_years']:g} years, extended support "
                                    f"{crore(tco.at[v, 'extended_support'])}, maintenance {crore(tco.at[v, 'maintenance'])}"
                                 for v in eligible.index},
        "risk_assessment": {"level": level[best], "flags": risks[best] or ["No risk flags"]},
        "selection_reasons": [f"Lowest TCO of the {len(eligible)} eligible vendors: {crore(b.tco)}",
                              f"Warranty {state['quotes'].at[best, 'warranty_years']:g} years "
                              f"[{state['evidence'][best]['warranty_years']}]",
                              f"Delivery {state['quotes'].at[best, 'delivery_days']:g} days "
                              f"[{state['evidence'][best]['delivery_days']}]",
                              f"SLA {state['quotes'].at[best, 'sla_response_hours']:g} hours "
                              f"[{state['evidence'][best]['sla_response_hours']}]"],
        "other_eligible": {v: f"TCO {crore(r.tco)}, {crore(r.tco - b.tco)} more, risk {level[v]}"
                           for v, r in eligible.iloc[1:].iterrows()},
        "requires_clarification": {v: validation[v]["failed_rules"][0]["rule"] + " / " +
                                   validation[v]["failed_rules"][0]["offered"] if validation[v]["failed_rules"]
                                   else "missing fields" for v in clarify.index},
        "cheaper_but_pending_clarification": cheaper_pending,
        "rejected": {v: "; ".join(f'{f["rule"]} (offered {f["offered"]}, required {f["required"]})'
                                  for f in validation[v]["failed_rules"] if f["result"] == "reject")
                     for v in tco.index if validation[v]["status"] == "Rejected"},
        "approval": "Draft for the procurement committee. No purchase order has been placed.",
    }


def comparison_table():
    """Criteria x vendor table for the screen (the report the procurement team reads)."""
    q, tco, val = state["quotes"], state["tco"], state["validation"]
    order = list(tco.index)
    def money(v):
        return f"{v / 1e7:,.2f} Cr"
    rows = {
        "Unit Price (INR)": [f"{q.at[v, 'unit_price']:,.0f}" for v in order],
        "Bulk Discount": [f"{q.at[v, 'bulk_discount_pct']:g}%" for v in order],
        "Procurement Cost": [money(tco.at[v, "procurement_cost"]) for v in order],
        "Extended Support": [money(tco.at[v, "extended_support"]) for v in order],
        "Maintenance (5 yr)": [money(tco.at[v, "maintenance"]) for v in order],
        "Other Charges": [money(tco.at[v, "other_charges"]) for v in order],
        "5-yr TCO": [money(tco.at[v, "tco"]) for v in order],
        "Warranty": [f"{q.at[v, 'warranty_years']:g} yr" for v in order],
        "Delivery": [f"{q.at[v, 'delivery_days']:g} d" for v in order],
        "SLA": [f"{q.at[v, 'sla_response_hours']:g} h" if pd.notna(q.at[v, "sla_response_hours"]) else "missing"
                for v in order],
        "Technical Compliance": ["No" if any(f["rule"] in ("Minimum RAM", "Minimum storage", "Storage type")
                                             for f in val[v]["failed_rules"]) else "Yes" for v in order],
        "Risk": [state.get("risk_level", {}).get(v, "-") for v in order],
        "Final Status": [("RECOMMENDED" if v == state.get("recommended") else val[v]["status"]) for v in order],
    }
    return {"title": "Vendor comparison (sorted by 5-year TCO, Cr = crore INR)",
            "columns": ["Criteria"] + [v.replace("Vendor ", "") for v in order],
            "rows": [[k] + v for k, v in rows.items()]}


def reset():
    state.clear()
