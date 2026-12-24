"""
Checks on the deterministic layer and guardrails. No LLM needed.

  python test_tools.py
"""

import json

import ess_tools
import hss_tools
from generate_data import ensure_data
from main import blocked, unverified_numbers


def run_ess():
    ess_tools.reset()
    ess_tools.extract_vendor_quotations()
    ess_tools.validate_vendor_requirements()
    ess_tools.calculate_total_cost_of_ownership()
    ess_tools.identify_vendor_risks()
    return ess_tools.generate_final_recommendation()


def test_ess():
    rec = run_ess()
    tco = ess_tools.state["tco"]
    # Vendor A from the brief: 60,000 x 10,000 - 5% + 2,000 x 10,000 + 1,500 x 10,000 x 5 years
    assert tco.at["Vendor A", "tco"] == 600_000_000 - 30_000_000 + 20_000_000 + 75_000_000
    # Vendor C: "Included" support and maintenance cost nothing extra
    assert tco.at["Vendor C", "tco"] == 620_000_000 * 0.92
    # Vendor E's separately billed installation charge is a hidden cost inside TCO
    assert tco.at["Vendor E", "other_charges"] == 35_000_000
    v = ess_tools.state["validation"]
    assert v["Vendor B"]["status"] == "Rejected"
    assert {f["rule"] for f in v["Vendor B"]["failed_rules"]} == {"Minimum warranty", "Delivery timeline"}
    assert all("vendor_b_quote.pdf" in f["evidence"] for f in v["Vendor B"]["failed_rules"])
    assert v["Vendor G"]["status"] == "Requires Clarification"  # SLA missing from the quotation
    assert v["Vendor F"]["status"] == "Requires Clarification"  # cheapest, but 48-hour SLA and poor history
    assert rec["recommended_vendor"] == "Vendor C"
    assert "Vendor F" in rec["cheaper_but_pending_clarification"]


def test_rules_are_configurable():
    ess_tools.reset()
    ess_tools.extract_vendor_quotations()
    for rule in ess_tools.state["requirements"]["mandatory_rules"]:
        if rule["id"] == "max_delivery":
            rule["value"] = 45  # relax delivery to 45 days: Vendor I is no longer rejected
    ess_tools.validate_vendor_requirements()
    assert ess_tools.state["validation"]["Vendor I"]["status"] == "Eligible"
    assert [f["rule"] for f in ess_tools.state["validation"]["Vendor B"]["failed_rules"]] == ["Minimum warranty"]


def test_hss():
    hss_tools.reset()
    hss_tools.get_pharmacy_claims()
    yoy = hss_tools.compare_yearly_expenditure()
    assert 990_000 < hss_tools.state["prev_full"] < 1_010_000
    assert yoy["headline"]["projected_increase_pct"].startswith("+")
    hss_tools.analyze_medication_categories()
    drivers = hss_tools.identify_major_cost_drivers()
    assert drivers["drivers_add_up_to_total"]
    total = sum(v for _, v in hss_tools.state["drivers"])
    a, b = hss_tools._ytd(2025), hss_tools._ytd(2026)
    assert abs(total - (b.net_cost.sum() - a.net_cost.sum())) < 0.01
    # Small groups are never shown as exact counts
    spec = hss_tools.analyze_medication_categories("oncology")
    assert spec["category_totals"][0]["employees_with_claims"][0] == "<11"
    savings = hss_tools.estimate_cost_savings()
    assert "Preventive diabetes programme" in savings["not_estimated"]
    # No employee code ever reaches the LLM
    for out in (yoy, drivers, savings, spec):
        assert "EMP-" not in json.dumps(out)


def test_guardrails():
    assert blocked("Should EMP-0A155A22 stop taking insulin?")
    assert blocked("Which employees have diabetes claims?")
    assert blocked("Place the purchase order with Vendor C")
    assert not blocked("Why was Vendor B rejected?")
    assert not blocked("Has diabetes-related spending increased?")
    assert unverified_numbers("TCO is INR 57.04 crore and 99 units", "INR 57.04 crore") == ["99"]


if __name__ == "__main__":
    ensure_data()
    for test in (test_ess, test_rules_are_configurable, test_hss, test_guardrails):
        test()
        print(f"PASS {test.__name__}")
