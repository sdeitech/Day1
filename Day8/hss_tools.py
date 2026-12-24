"""
HSS - Pharmacy Benefit Analytics tools. Pure Python (pandas, NumPy, scikit-learn): every figure is computed here.
The LLM only plans the investigation and explains what these tools return.

Privacy: tools return population-level aggregates only, never an employee row. Groups smaller than
min_group_size (11) are suppressed. There is no diagnosis data: drug category is used as a proxy, and is
labelled as such.

Expenditure = net employer cost = drug cost - member out-of-pocket - rebates.

Workflow:  get_pharmacy_claims -> compare_yearly_expenditure -> analyze_medication_categories
           -> identify_major_cost_drivers -> estimate_cost_savings
"""

import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression

DATA = Path(__file__).parent / "data" / "hss"
state = {}
PREV, CURR = 2025, 2026


def usd(value):
    return f"${value:,.0f}"


def pct(new, old):
    return f"{(new - old) / old * 100:+.1f}%" if old else "n/a (no previous-year value)"


def count(n):
    """Suppress small groups so that no individual can be singled out."""
    return int(n) if n >= state["assumptions"]["min_group_size"] else f"<{state['assumptions']['min_group_size']}"


# ---------- Step 1: retrieve the data ----------
def get_pharmacy_claims():
    claims = pd.read_csv(DATA / "pharmacy_claims.csv", parse_dates=["claim_date"])
    employees = pd.read_csv(DATA / "employee_benefits.csv")
    catalogue = pd.read_csv(DATA / "drug_catalogue.csv")
    issues = {"duplicate_claim_ids": int(claims.claim_id.duplicated().sum()),
              "negative_amounts": int((claims[["drug_cost", "member_oop", "rebate"]] < 0).any(axis=1).sum()),
              "claims_from_unenrolled_employees": 0}
    claims = claims.drop_duplicates("claim_id")
    claims = claims[(claims[["drug_cost", "member_oop", "rebate"]] >= 0).all(axis=1)]
    claims["year"] = claims.claim_date.dt.year
    claims["month"] = claims.claim_date.dt.month
    claims["net_cost"] = claims.employer_paid - claims.rebate
    enrolled = {y: set(employees.loc[employees[f"enrolled_{y}"] == 1, "employee_code"]) for y in (PREV, CURR)}
    ok = np.array([code in enrolled[y] for code, y in zip(claims.employee_code, claims.year)])
    issues["claims_from_unenrolled_employees"] = int((~ok).sum())
    claims = claims[ok]
    last = claims[claims.year == CURR].claim_date.max()
    state.update(claims=claims, employees=employees, catalogue=catalogue, enrolled=enrolled,
                 last_month=int(last.month),
                 assumptions=json.loads((DATA / "savings_assumptions.json").read_text()))
    return {
        "claims_loaded": len(claims),
        "previous_year": f"{PREV}: full year, {int((claims.year == PREV).sum())} claims",
        "current_year": f"{CURR}: January to {last:%B} (data ends {last:%d %b %Y}), "
                        f"{int((claims.year == CURR).sum())} claims; the rest of the year is projected",
        "covered_employees": {str(y): len(enrolled[y]) for y in (PREV, CURR)},
        "data_quality": issues,
        "fields": ["drug category", "brand/generic", "specialty flag", "pharmacy network", "drug cost",
                   "member out-of-pocket", "rebate", "employer paid", "claim date", "pseudonymised employee code"],
        "not_available": "No diagnosis data. Condition trends use drug category as a proxy "
                         "(for example, diabetes = employees with a diabetes medication claim).",
        "expenditure_definition": "Net employer cost = drug cost - member out-of-pocket - rebates",
    }


def _ytd(year):
    """Same months in both years (January to the last month of current data): a like-for-like comparison."""
    c = state["claims"]
    return c[(c.year == year) & (c.month <= state["last_month"])]


def _kpis(frame, year):
    members = len(state["enrolled"][year])
    users = frame.employee_code.nunique()
    spend = frame.net_cost.sum()
    return {"net_cost": spend, "covered_employees": members, "employees_with_claims": users,
            "utilization_rate": users / members, "claims": len(frame), "claims_per_employee": len(frame) / members,
            "cost_per_claim": spend / len(frame), "cost_per_employee": spend / members,
            "brand_cost": frame.loc[frame.brand_generic == "Brand", "net_cost"].sum(),
            "generic_cost": frame.loc[frame.brand_generic == "Generic", "net_cost"].sum(),
            "generic_claim_share": (frame.brand_generic == "Generic").mean(),
            "specialty_cost": frame.loc[frame.specialty, "net_cost"].sum(),
            "rebates": frame.rebate.sum(), "member_oop": frame.member_oop.sum()}


# ---------- Step 2: year-over-year expenditure ----------
def compare_yearly_expenditure():
    c = state["claims"]
    prev_full = c[c.year == PREV].net_cost.sum()
    monthly = c[c.year == CURR].groupby("month").net_cost.sum()
    # Projection: a straight-line trend through this year's months, extended to December
    model = LinearRegression().fit(monthly.index.to_numpy().reshape(-1, 1), monthly.to_numpy())
    rest = np.arange(state["last_month"] + 1, 13).reshape(-1, 1)
    remaining = float(model.predict(rest).sum()) if len(rest) else 0.0
    projected = monthly.sum() + remaining
    a, b = _kpis(_ytd(PREV), PREV), _kpis(_ytd(CURR), CURR)
    state.update(kpi_prev=a, kpi_curr=b, projected=projected, prev_full=prev_full)

    quarters = c.assign(q=(c.month - 1) // 3 + 1).groupby(["year", "q"]).net_cost.sum()
    networks = {n: {str(PREV): usd(g[g.year == PREV].net_cost.sum()), str(CURR) + "_ytd": usd(g[g.year == CURR].net_cost.sum())}
                for n, g in pd.concat([_ytd(PREV), _ytd(CURR)]).groupby("pharmacy_network")}
    span = f"Jan-{pd.Timestamp(2000, state['last_month'], 1):%b}"
    return {
        "headline": {
            "previous_year_actual": usd(prev_full),
            "current_year_projected": usd(projected),
            "projected_increase": usd(projected - prev_full),
            "projected_increase_pct": pct(projected, prev_full),
            "how_projected": f"{span} {CURR} actual {usd(monthly.sum())} + rest of year {usd(remaining)} from a "
                             f"linear trend (scikit-learn LinearRegression on {len(monthly)} monthly totals, "
                             f"R squared {model.score(monthly.index.to_numpy().reshape(-1, 1), monthly.to_numpy()):.2f})",
        },
        f"like_for_like_{span}": {
            "net_cost": [usd(a["net_cost"]), usd(b["net_cost"]), pct(b["net_cost"], a["net_cost"])],
            "covered_employees": [a["covered_employees"], b["covered_employees"],
                                  pct(b["covered_employees"], a["covered_employees"])],
            "employees_with_claims": [a["employees_with_claims"], b["employees_with_claims"],
                                      pct(b["employees_with_claims"], a["employees_with_claims"])],
            "utilization_rate": [f"{a['utilization_rate']:.1%}", f"{b['utilization_rate']:.1%}"],
            "claims": [a["claims"], b["claims"], pct(b["claims"], a["claims"])],
            "claims_per_employee": [round(a["claims_per_employee"], 2), round(b["claims_per_employee"], 2),
                                    pct(b["claims_per_employee"], a["claims_per_employee"])],
            "average_cost_per_claim": [usd(a["cost_per_claim"]), usd(b["cost_per_claim"]),
                                       pct(b["cost_per_claim"], a["cost_per_claim"])],
            "average_cost_per_employee": [usd(a["cost_per_employee"]), usd(b["cost_per_employee"]),
                                          pct(b["cost_per_employee"], a["cost_per_employee"])],
            "brand_cost": [usd(a["brand_cost"]), usd(b["brand_cost"]), pct(b["brand_cost"], a["brand_cost"])],
            "generic_cost": [usd(a["generic_cost"]), usd(b["generic_cost"]), pct(b["generic_cost"], a["generic_cost"])],
            "generic_share_of_claims": [f"{a['generic_claim_share']:.1%}", f"{b['generic_claim_share']:.1%}"],
            "specialty_cost": [usd(a["specialty_cost"]), usd(b["specialty_cost"]),
                               pct(b["specialty_cost"], a["specialty_cost"])],
            "rebates_received": [usd(a["rebates"]), usd(b["rebates"]), pct(b["rebates"], a["rebates"])],
            "format": f"[{PREV}, {CURR}, change]",
        },
        "by_pharmacy_network": networks,
        "quarterly_net_cost": {f"{y} Q{q}": usd(v) for (y, q), v in quarters.items()},
        "note": f"Q4 {CURR} is incomplete (data ends in {pd.Timestamp(2000, state['last_month'], 1):%B}).",
    }


# ---------- Step 3: medication categories, diabetes and specialty ----------
def analyze_medication_categories(category="all"):
    overview = _category_overview()
    if category.lower() in ("all", ""):
        return overview
    a, b = _ytd(PREV), _ytd(CURR)
    names = sorted(state["claims"].drug_category.unique())
    match = [n for n in names if category.lower() in n.lower()]
    if not match:
        raise ValueError(f"Unknown category '{category}'. Known: {', '.join(names)}")
    a, b = a[a.drug_category.isin(match)], b[b.drug_category.isin(match)]
    detail = {}
    for drug in sorted(set(a.drug_name) | set(b.drug_name)):
        x, y = a[a.drug_name == drug], b[b.drug_name == drug]
        detail[drug] = {"net_cost": [usd(x.net_cost.sum()), usd(y.net_cost.sum()), pct(y.net_cost.sum(), x.net_cost.sum())],
                        "claims": [len(x), len(y)], "employees": [count(x.employee_code.nunique()), count(y.employee_code.nunique())],
                        "gross_cost_per_claim": [usd(x.drug_cost.mean()) if len(x) else "-", usd(y.drug_cost.mean()) if len(y) else "-"],
                        "rebate_rate": [f"{x.rebate.sum() / x.drug_cost.sum():.1%}" if len(x) else "-",
                                        f"{y.rebate.sum() / y.drug_cost.sum():.1%}" if len(y) else "-"]}
    networks = {n: [usd(a[a.pharmacy_network == n].net_cost.sum()), usd(b[b.pharmacy_network == n].net_cost.sum())]
                for n in sorted(set(a.pharmacy_network) | set(b.pharmacy_network))}
    totals = [c for c in overview["categories_ranked_by_increase"] if c["category"] in match]
    out = {"period": overview["period"], "total_increase_all_categories": overview["total_increase"],
           "category_totals": totals, "by_drug": detail, "by_network": networks,
           "format": f"[{PREV}, {CURR}, change]"}
    if "Diabetes" in match:
        out["diabetes_population"] = overview["diabetes"]
    if any(m.startswith("Specialty") for m in match):
        out["specialty_overall"] = overview["specialty"]
    return out


def _category_overview():
    a, b = _ytd(PREV), _ytd(CURR)
    table = []
    total_increase = b.net_cost.sum() - a.net_cost.sum()
    for cat in sorted(set(a.drug_category) | set(b.drug_category)):
        x, y = a[a.drug_category == cat], b[b.drug_category == cat]
        table.append({"category": cat, "prev": x.net_cost.sum(), "curr": y.net_cost.sum(),
                      "change": y.net_cost.sum() - x.net_cost.sum(), "claims_prev": len(x), "claims_curr": len(y),
                      "emp_prev": x.employee_code.nunique(), "emp_curr": y.employee_code.nunique()})
    table = pd.DataFrame(table).sort_values("change", ascending=False)
    table["share_of_increase"] = table.change / total_increase
    state["categories"] = table

    def group(mask_a, mask_b, members):
        x, y = a[mask_a], b[mask_b]
        ex, ey = x.employee_code.nunique(), y.employee_code.nunique()
        out = {"net_cost": [usd(x.net_cost.sum()), usd(y.net_cost.sum()), pct(y.net_cost.sum(), x.net_cost.sum())],
               "claims": [len(x), len(y), pct(len(y), len(x))],
               "employees_with_claims": [count(ex), count(ey)],
               "cost_per_claim": [usd(x.net_cost.mean()), usd(y.net_cost.mean()), pct(y.net_cost.mean(), x.net_cost.mean())]}
        if members:
            out["share_of_covered_employees"] = [f"{ex / len(state['enrolled'][PREV]):.1%}",
                                                 f"{ey / len(state['enrolled'][CURR]):.1%}"]
        return out

    diabetes = group(a.drug_category == "Diabetes", b.drug_category == "Diabetes", True)
    glp_a, glp_b = a[a.drug_name == "GLP-1 agonist"], b[b.drug_name == "GLP-1 agonist"]
    dia_a, dia_b = a[a.drug_category == "Diabetes"], b[b.drug_category == "Diabetes"]
    diabetes["glp1_share_of_diabetes_cost"] = [f"{glp_a.net_cost.sum() / dia_a.net_cost.sum():.1%}",
                                               f"{glp_b.net_cost.sum() / dia_b.net_cost.sum():.1%}"]
    diabetes["glp1_employees"] = [count(glp_a.employee_code.nunique()), count(glp_b.employee_code.nunique())]
    diabetes["member_oop_per_diabetes_claim"] = [usd(dia_a.member_oop.mean()), usd(dia_b.member_oop.mean())]
    diabetes["proxy_note"] = "Employees with a diabetes medication claim (no diagnosis data used)"

    specialty = group(a.specialty, b.specialty, False)
    specialty["share_of_total_cost"] = [f"{a[a.specialty].net_cost.sum() / a.net_cost.sum():.1%}",
                                        f"{b[b.specialty].net_cost.sum() / b.net_cost.sum():.1%}"]
    for name, x, y in (("specialty_pharmacy_Y_share_of_specialty_claims", a[a.specialty], b[b.specialty]),):
        specialty[name] = [f"{(x.pharmacy_network == 'Specialty Pharmacy Y').mean():.1%}",
                           f"{(y.pharmacy_network == 'Specialty Pharmacy Y').mean():.1%}"]
    return {
        "period": f"Jan-{pd.Timestamp(2000, state['last_month'], 1):%b}, {PREV} vs {CURR}",
        "total_increase": usd(total_increase),
        "categories_ranked_by_increase": [
            {"category": r.category, "net_cost": [usd(r.prev), usd(r.curr)], "change": usd(r.change),
             "change_pct": pct(r.curr, r.prev), "share_of_total_increase": f"{r.share_of_increase:.1%}",
             "claims": [r.claims_prev, r.claims_curr], "employees_with_claims": [count(r.emp_prev), count(r.emp_curr)]}
            for r in table.itertuples()],
        "diabetes": diabetes,
        "specialty": specialty,
        "privacy": f"Groups under {state['assumptions']['min_group_size']} employees are shown as "
                   f"<{state['assumptions']['min_group_size']}.",
    }


# ---------- Step 4: cost-driver decomposition ----------
def identify_major_cost_drivers():
    """
    Splits the like-for-like increase into parts that add up exactly:
      enrolment     more covered employees, at last year's claims per employee and cost per claim
      utilization   more claims per employee
      drug mix      claims moving to drugs that cost more (e.g. specialty, GLP-1)
      network mix   the same drugs filled at more expensive pharmacies
      price         higher cost per claim for the same drug at the same pharmacy
      plan design   change in member out-of-pocket per claim (employer pays the difference)
      rebates       change in rebate per claim
    """
    a, b = _ytd(PREV), _ytd(CURR)
    M0, M1 = len(state["enrolled"][PREV]), len(state["enrolled"][CURR])
    N0, N1 = len(a), len(b)
    S0, S1 = a.net_cost.sum(), b.net_cost.sum()
    C0 = S0 / N0
    enrol = (M1 - M0) * (N0 / M0) * C0
    util = (N1 - N0 * M1 / M0) * C0

    seg = ["drug_name", "pharmacy_network"]
    agg = lambda f: f.groupby(seg).agg(n=("net_cost", "size"), net=("net_cost", "sum"), gross=("drug_cost", "sum"),
                                       oop=("member_oop", "sum"), reb=("rebate", "sum"))
    s0, s1 = agg(a), agg(b)
    both = s0.join(s1, lsuffix="0", rsuffix="1", how="outer").fillna(0)
    for k in ("net", "gross", "oop", "reb"):  # per-claim values; a segment new this year uses this year's value
        both[k + "_pc1"] = np.where(both.n1 > 0, both[k + "1"] / both.n1.replace(0, 1), 0)
        both[k + "_pc0"] = np.where(both.n0 > 0, both[k + "0"] / both.n0.replace(0, 1), both[k + "_pc1"])
    both["sh0"], both["sh1"] = both.n0 / N0, both.n1 / N1
    seg_mix = N1 * ((both.sh1 - both.sh0) * both.net_pc0).sum()
    price = (both.n1 * (both.gross_pc1 - both.gross_pc0)).sum()
    plan = -(both.n1 * (both.oop_pc1 - both.oop_pc0)).sum()
    rebates = -(both.n1 * (both.reb_pc1 - both.reb_pc0)).sum()

    d0 = a.groupby("drug_name").net_cost.agg(["size", "mean"])
    d1 = b.groupby("drug_name").net_cost.agg(["size"])
    drugs = d0.join(d1, rsuffix="1", how="outer").fillna(0)
    drugs["contribution"] = N1 * (drugs["size1"] / N1 - drugs["size"] / N0) * (drugs["mean"] - C0)
    drug_mix = drugs.contribution.sum()
    network_mix = seg_mix - drug_mix
    rising = drugs[(drugs["size1"] / N1 > drugs["size"] / N0) & (drugs["mean"] > C0)]
    top_mix = rising.contribution.sort_values(ascending=False)

    drivers = {"Drug mix shift (more claims for high-cost drugs)": drug_mix,
               "Higher cost per claim for the same drug (price)": price,
               "More claims per covered employee (utilization)": util,
               "More covered employees (enrolment)": enrol,
               "Pharmacy network mix (same drugs at costlier pharmacies)": network_mix,
               "Lower rebates per claim": rebates,
               "Plan design (members pay less, employer pays more)": plan}
    total = S1 - S0
    check = sum(drivers.values())
    ranked = sorted(drivers.items(), key=lambda kv: -kv[1])
    state["drivers"] = ranked
    state["drug_mix_top"] = top_mix
    return {
        "period": f"Jan-{pd.Timestamp(2000, state['last_month'], 1):%b}, {PREV} vs {CURR}",
        "total_increase": usd(total),
        "drivers_ranked": [{"driver": k, "amount": usd(v), "share_of_increase": f"{v / total:.1%}"} for k, v in ranked],
        "drivers_add_up_to_total": bool(abs(check - total) < 1),
        "drug_mix_detail": {"high_cost_drugs_gaining_share": {d: usd(v) for d, v in top_mix.items()},
                            "rest_of_drug_mix": usd(drug_mix - top_mix.sum()) + " (cheaper drugs losing share "
                                                "of claims, which raises the average cost per claim)"},
        "supporting_facts": {
            "covered_employees": f"{M0} -> {M1}",
            "claims_per_employee": f"{N0 / M0:.2f} -> {N1 / M1:.2f}",
            "net_cost_per_claim": f"{usd(C0)} -> {usd(S1 / N1)}",
        },
        "caution": "This splits the change arithmetically. It shows where the money went, not why people needed "
                   "the medication. Disease prevalence shows up inside utilization and drug mix; it is not a "
                   "separate cause proven by this data.",
    }


# ---------- Step 5: savings, only where the data supports an estimate ----------
def estimate_cost_savings():
    a, b = _ytd(PREV), _ytd(CURR)
    cat, assume = state["catalogue"], state["assumptions"]
    annual = 12 / state["last_month"]  # scale year-to-date to a 12-month run rate
    out = []

    # 1. Brand drugs that have a generic alternative in the same category: review with clinicians and the PBM
    conv = assume["generic_review_conversion_pct"] / 100
    for drug in cat[(cat.brand_generic == "Brand") & cat.generic_alternative_available].drug_name:
        group = cat.loc[cat.drug_name == drug, "drug_category"].iloc[0]
        generic = cat[(cat.drug_category == group) & (cat.brand_generic == "Generic")].drug_name
        x, g = b[b.drug_name == drug], b[b.drug_name.isin(generic)]
        if len(x) and len(g):
            saving = len(x) * annual * (x.net_cost.mean() - g.net_cost.mean()) * conv
            out.append({"opportunity": f"Generic alternative review: {drug}", "annual_saving": saving,
                        "basis": f"{len(x)} claims YTD at {usd(x.net_cost.mean())} vs generic {usd(g.net_cost.mean())} "
                                 f"per claim; assumes {assume['generic_review_conversion_pct']}% move after clinical review",
                        "owner": "Clinicians and pharmacy benefit manager"})

    # 2. Same drug, cheaper pharmacy: specialty Y vs X, retail B vs A
    for costly, cheap, key in (("Specialty Pharmacy Y", "Specialty Pharmacy X", "specialty_network_steerage_pct"),
                               ("Retail Network B", "Retail Network A", "retail_network_steerage_pct")):
        share, saving, claims = assume[key] / 100, 0.0, 0
        for drug, grp in b.groupby("drug_name"):
            x, y = grp[grp.pharmacy_network == costly], grp[grp.pharmacy_network == cheap]
            if len(x) and len(y) and x.net_cost.mean() > y.net_cost.mean():
                saving += len(x) * annual * (x.net_cost.mean() - y.net_cost.mean()) * share
                claims += len(x)
        if saving:
            out.append({"opportunity": f"Network pricing: {costly} vs {cheap}", "annual_saving": saving,
                        "basis": f"{claims} claims YTD for drugs that cost less at {cheap}; assumes "
                                 f"{assume[key]}% of them move", "owner": "Benefits team and PBM"})

    # 3. Rebate erosion on GLP-1: back to last year's rebate rate
    x, y = a[a.drug_name == "GLP-1 agonist"], b[b.drug_name == "GLP-1 agonist"]
    r0, r1 = x.rebate.sum() / x.drug_cost.sum(), y.rebate.sum() / y.drug_cost.sum()
    if r1 < r0:
        out.append({"opportunity": "Rebate negotiation: GLP-1 agonist", "annual_saving": (r0 - r1) * y.drug_cost.sum() * annual,
                    "basis": f"Rebate rate fell from {r0:.1%} to {r1:.1%}; saving if last year's rate is restored",
                    "owner": "Procurement and PBM"})

    estimated = sum(o["annual_saving"] for o in out)
    state["savings"] = out
    return {
        "annual_run_rate_basis": f"Jan-{pd.Timestamp(2000, state['last_month'], 1):%b} {CURR} scaled to 12 months",
        "opportunities": [{**o, "annual_saving": usd(o["annual_saving"])} for o in
                          sorted(out, key=lambda o: -o["annual_saving"])],
        "total_estimated_annual_saving": usd(estimated),
        "not_estimated": {
            "Specialty drug contracting": "Needs contract and price quotes, which are not in this data",
            "Preventive diabetes programme": "Needs programme cost and health outcome data, which are not available",
            "Plan design review (2026 diabetes copay cap)": "Shown as a cost driver only; changing member cost-share "
                                                           "needs benefits, legal and clinical review",
        },
        "safeguard": "These are review opportunities for benefit managers. No medication is changed or stopped "
                     "without the prescriber and the patient.",
    }


# ---------- Tables for the screen ----------
def report_tables():
    tables = []
    if "drivers" in state:
        total = sum(v for _, v in state["drivers"])
        tables.append({"title": "Cost drivers (like-for-like, add up to the total increase)",
                       "columns": ["Driver", "Amount", "Share of increase"],
                       "rows": [[k, usd(v), f"{v / total:.1%}"] for k, v in state["drivers"]]
                               + [["Total increase", usd(total), "100.0%"]]})
    if "categories" in state:
        tables.append({"title": f"Net cost by medication category (Jan-{pd.Timestamp(2000, state['last_month'], 1):%b})",
                       "columns": ["Category", str(PREV), str(CURR), "Change", "Share of increase"],
                       "rows": [[r.category, usd(r.prev), usd(r.curr), pct(r.curr, r.prev), f"{r.share_of_increase:.1%}"]
                                for r in state["categories"].itertuples()]})
    if "savings" in state and state["savings"]:
        tables.append({"title": "Savings opportunities (annual, for review)",
                       "columns": ["Opportunity", "Estimated saving", "Owner"],
                       "rows": [[o["opportunity"], usd(o["annual_saving"]), o["owner"]]
                                for o in sorted(state["savings"], key=lambda o: -o["annual_saving"])]
                               + [["Total", usd(sum(o["annual_saving"] for o in state["savings"])), ""]]})
    return tables


def reset():
    state.clear()
