"""
Offline checks (no Groq key needed): access control, trends, "Not available" and citation guard.
Run:  python test_offline.py
"""

from agent.agent import validate_citations
from agent.store import load_store
from agent.tools import ToolBox

st = load_store()
U = st.users
passed = failed = 0


def check(name, cond):
    global passed, failed
    print(("PASS " if cond else "FAIL ") + name)
    passed += bool(cond)
    failed += not cond


def tb(uid):
    u = U[uid]
    return ToolBox(st, u, "HSS" if u["role"] in ("doctor", "nurse", "intern") else "ESS")


# ---- Access control ----
check("Doctor finds own patient", "matches" in tb("u_mehta").find_patient("Ramesh"))
check("Doctor cannot find other doctor's patient", "matches" not in tb("u_mehta").find_patient("Fatima Khan"))
check("Doctor denied profile of non-assigned patient", "error" in tb("u_mehta").get_patient_profile("P004"))
check("Nurse sees ward patient", "error" not in tb("u_anita").get_patient_profile("P002"))
check("Nurse denied other ward", "error" in tb("u_anita").get_patient_profile("P008"))
check("Intern sees nothing", "matches" not in tb("u_karan").find_patient("Ramesh"))
r = tb("u_rahul").search_documents("psychiatry anxiety sertraline", patient_id="P008")
check("Nurse cannot see restricted psych note",
      all(d["doc_type"] != "psych_note" for d in r.get("documents", [])))
r = tb("u_iyer").search_documents("psychiatry anxiety sertraline", patient_id="P008")
check("Assigned doctor CAN see restricted psych note",
      any(d["doc_type"] == "psych_note" for d in r.get("documents", [])))
meds = tb("u_rahul").get_medications("P008")["medications"]
check("Nurse does not see restricted medicine", all(m["medication"] != "Sertraline" for m in meds))
check("Billing denied vitals", "ACCESS DENIED" in str(tb("u_sameer").get_vitals_trend("P002")))
check("Billing denied labs", "ACCESS DENIED" in str(tb("u_sameer").get_lab_results("P002")))
r = tb("u_sameer").search_documents("diagnosis notes BNP")
check("Billing only gets admin/discharge docs",
      all(d["doc_type"] in ("admin_record", "discharge_summary") for d in r.get("documents", [])))
check("Billing profile is basic (no diagnosis)", "primary_diagnosis" not in tb("u_sameer").get_patient_profile("P001"))
check("Records officer searches whole archive", len(tb("u_priya").search_documents("nephrology referral")
                                                    .get("documents", [])) > 0)

# ---- Trends computed in code ----
v = tb("u_mehta").get_vitals_trend("P001")["vitals"]
check("P001 BP systolic IMPROVING", v["bp_systolic"]["assessment"].startswith("IMPROVING"))
v = tb("u_mehta").get_vitals_trend("P002")["vitals"]
check("P002 SpO2 DECLINING", v["spo2"]["assessment"].startswith("DECLINING"))
check("P002 weight rising", v["weight_kg"]["direction"] == "rising")
v = tb("u_iyer").get_vitals_trend("P004")["vitals"]
check("P004 SpO2 DECLINING", v["spo2"]["assessment"].startswith("DECLINING"))
v = tb("u_iyer").get_vitals_trend("P005")["vitals"]
check("P005 temperature IMPROVING", v["temperature_c"]["assessment"].startswith("IMPROVING"))
labs = tb("u_iyer").get_lab_results("P007", "eGFR")["tests"]
check("P007 eGFR DECLINING", "DECLINING" in labs["eGFR"]["trend"])
labs = tb("u_mehta").get_lab_results("P003", "HbA1c")["tests"]
check("P003 HbA1c IMPROVING", "IMPROVING" in labs["HbA1c"]["trend"])

# ---- Not available ----
check("P006 glucose NOT AVAILABLE",
      "NOT AVAILABLE" in str(tb("u_mehta").get_vitals_trend("P006", ["blood_glucose_mgdl"])))
check("P006 lipid panel NOT AVAILABLE", "NOT AVAILABLE" in str(tb("u_mehta").get_lab_results("P006", "LDL")))
check("P006 allergies NOT AVAILABLE", "NOT AVAILABLE" in str(tb("u_mehta").get_patient_profile("P006")["allergies"]))

# ---- Citation guard ----
t = tb("u_mehta")
t.get_patient_profile("P001")
ans, cited, warn = validate_citations("BP ok [source: vitals_monitor/VITALS-P001.csv] age 58 "
                                      "[source: archive/patient_master_index.json]", t.sources_seen)
check("Uncited-by-tool source is removed", "VITALS-P001" not in ans and warn)
check("Real source is kept", cited == ["archive/patient_master_index.json"])

print(f"\n{passed} passed, {failed} failed")
raise SystemExit(1 if failed else 0)
