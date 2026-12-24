"""
Synthetic data for the Day 8 demo. Everything here is invented.

ESS: 12 vendor quotations for 10,000 laptops, written as PDF, Excel and CSV files with different wording,
     plus the company's procurement rules (requirements.json) and past vendor performance.
HSS: two years of pharmacy claims for a company's employees, an enrolment file and a drug catalogue.
     Employee IDs are pseudonymised codes. There is no diagnosis column: drug category is the only proxy.

  python generate_data.py      rebuild all data (same seed, same numbers)
"""

import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd

DATA = Path(__file__).parent / "data"
ESS_DIR, HSS_DIR = DATA / "ess", DATA / "hss"


# ====================================================================================
# ESS: vendor quotations
# ====================================================================================
REQUIREMENTS = {
    "product": "Business Laptop",
    "quantity": 10000,
    "ownership_years": 5,
    "currency": "INR",
    # Every mandatory rule is data, not code. Change a value here and re-run: no code changes.
    # on_fail: "reject" = Rejected, "clarify" = Requires Clarification.
    # if_missing: what happens when the quotation does not state the field.
    "mandatory_rules": [
        {"id": "min_ram", "field": "ram_gb", "op": ">=", "value": 16, "unit": "GB",
         "label": "Minimum RAM", "on_fail": "reject", "if_missing": "clarify"},
        {"id": "min_storage", "field": "storage_gb", "op": ">=", "value": 512, "unit": "GB",
         "label": "Minimum storage", "on_fail": "reject", "if_missing": "clarify"},
        {"id": "ssd", "field": "storage_type", "op": "==", "value": "SSD", "unit": "",
         "label": "Storage type", "on_fail": "reject", "if_missing": "clarify"},
        {"id": "min_warranty", "field": "warranty_years", "op": ">=", "value": 3, "unit": "years",
         "label": "Minimum warranty", "on_fail": "reject", "if_missing": "clarify"},
        {"id": "max_delivery", "field": "delivery_days", "op": "<=", "value": 30, "unit": "days",
         "label": "Delivery timeline", "on_fail": "reject", "if_missing": "clarify"},
        {"id": "full_quantity", "field": "quantity_offered", "op": ">=", "value": 10000, "unit": "units",
         "label": "Can supply full quantity", "on_fail": "reject", "if_missing": "clarify"},
        {"id": "sla", "field": "sla_response_hours", "op": "<=", "value": 24, "unit": "hours",
         "label": "Support SLA response", "on_fail": "clarify", "if_missing": "clarify"},
        {"id": "history", "field": "on_time_delivery_pct", "op": ">=", "value": 85, "unit": "%",
         "label": "Past on-time delivery", "on_fail": "clarify", "if_missing": "ignore"},
    ],
    # Risk thresholds used by identify_vendor_risks (they flag, they never reject)
    "risk_thresholds": {"price_deviation_pct": 15, "max_defect_rate_pct": 3.0, "min_payment_terms_days": 30},
}

# (file, vendor, fields as the vendor wrote them). Different labels on purpose: extraction must map them.
QUOTES = [
    ("vendor_a_quote.pdf", "Vendor A", {
        "Quotation Ref": "VA-2026-118", "Product Model": "ProBook 14 G9",
        "Unit Price": "INR 60,000 per unit", "Bulk Discount": "5% on orders above 5,000 units",
        "Quantity Offered": "10,000 units", "Processor": "Intel Core i5, 13th Gen", "RAM": "16 GB DDR5",
        "Storage": "512 GB NVMe SSD", "Warranty": "3 years onsite",
        "Extended Support": "INR 2,000 per unit", "Annual Maintenance": "INR 1,500 per unit per year",
        "Delivery": "20 days from PO", "Payment Terms": "Net 45 days", "SLA Response": "8 hours",
        "Replacement Policy": "Advance replacement within 5 business days"}),
    ("vendor_b_quote.pdf", "Vendor B", {
        "Quotation Ref": "VB/Q/7781", "Product Model": "Latitude 5450",
        "Unit Price": "INR 56,000 per unit", "Bulk Discount": "2%", "Quantity Offered": "10,000 units",
        "Processor": "Intel Core i5, 13th Gen", "RAM": "16 GB", "Storage": "512 GB SSD",
        "Warranty": "1 year carry-in", "Extended Support": "INR 5,000 per unit",
        "Annual Maintenance": "INR 1,800 per unit per year", "Delivery": "45 days",
        "Payment Terms": "Net 30 days", "SLA Response": "24 hours",
        "Replacement Policy": "Repair only, no replacement"}),
    ("vendor_c_quote.xlsx", "Vendor C", {
        "Quote No": "C-55120", "Model": "ThinkPad E14 Gen 6", "Price per Unit (INR)": "62000",
        "Volume Discount": "8%", "Units Available": "12000", "CPU": "AMD Ryzen 5 7535U",
        "Memory": "16 GB", "Disk": "512 GB SSD", "Standard Warranty": "5 years onsite",
        "Extended Support Cost": "Included", "AMC per unit per year": "Included",
        "Lead Time": "25 days", "Payment": "Net 60 days", "Support Response Time": "4 hours",
        "Replacement": "Next-business-day replacement"}),
    ("vendor_d_quote.csv", "Vendor D", {
        "Quote Ref": "D-0091", "Model": "VivoBook Pro 15", "Unit Price": "54000", "Discount": "4%",
        "Quantity Offered": "10000", "Processor": "Intel Core i5", "RAM": "8 GB", "Storage": "512 GB SSD",
        "Warranty": "3 years", "Extended Support": "2500", "Annual Maintenance": "2000",
        "Delivery": "28 days", "Payment Terms": "Net 30 days", "SLA Response": "24 hours",
        "Replacement Policy": "Replacement after 3 failed repairs"}),
    ("vendor_e_quote.xlsx", "Vendor E", {
        "Quote No": "E-2026-04", "Model": "TravelMate P2", "Price per Unit (INR)": "58000",
        "Volume Discount": "6%", "Units Available": "10000", "CPU": "Intel Core i5", "Memory": "16 GB",
        "Disk": "512 GB SSD", "Standard Warranty": "3 years", "Extended Support Cost": "1500",
        "AMC per unit per year": "1200", "Lead Time": "30 days", "Payment": "Net 45 days",
        "Support Response Time": "8 hours", "Replacement": "Replacement within 7 days",
        "Installation & Logistics": "INR 3,500 per unit (billed separately)"}),
    ("vendor_f_quote.csv", "Vendor F", {
        "Quote Ref": "F-881", "Model": "Generic Biz 14", "Unit Price": "41000", "Discount": "3%",
        "Quantity Offered": "10000", "Processor": "Intel Core i5", "RAM": "16 GB", "Storage": "512 GB SSD",
        "Warranty": "3 years", "Extended Support": "1000", "Annual Maintenance": "1000",
        "Delivery": "21 days", "Payment Terms": "100% advance", "SLA Response": "48 hours",
        "Replacement Policy": "Not specified"}),
    ("vendor_g_quote.pdf", "Vendor G", {
        "Quotation Ref": "G/26/339", "Product Model": "Elite 640", "Unit Price": "INR 59,500 per unit",
        "Bulk Discount": "5%", "Quantity Offered": "10,000 units", "Processor": "Intel Core i5",
        "RAM": "16 GB", "Storage": "512 GB SSD", "Warranty": "3 years",
        "Extended Support": "INR 1,800 per unit", "Annual Maintenance": "INR 1,400 per unit per year",
        "Delivery": "26 days", "Payment Terms": "Net 45 days",
        "Replacement Policy": "Replacement within 10 days"}),          # no SLA stated
    ("vendor_h_quote.xlsx", "Vendor H", {
        "Quote No": "H-7710", "Model": "Swift Pro 14", "Price per Unit (INR)": "61000",
        "Volume Discount": "7%", "Units Available": "15000", "CPU": "Intel Core i7", "Memory": "16 GB",
        "Disk": "1 TB SSD", "Standard Warranty": "4 years", "Extended Support Cost": "1000",
        "AMC per unit per year": "1000", "Lead Time": "18 days", "Payment": "Net 45 days",
        "Support Response Time": "8 hours", "Replacement": "Replacement within 5 days"}),
    ("vendor_i_quote.csv", "Vendor I", {
        "Quote Ref": "I-3302", "Model": "Inspiron 14 Plus", "Unit Price": "57500", "Discount": "5%",
        "Quantity Offered": "10000", "Processor": "Intel Core i5", "RAM": "16 GB", "Storage": "512 GB SSD",
        "Warranty": "3 years", "Extended Support": "2200", "Annual Maintenance": "1600",
        "Delivery": "35 days", "Payment Terms": "Net 30 days", "SLA Response": "12 hours",
        "Replacement Policy": "Replacement within 7 days"}),
    ("vendor_j_quote.pdf", "Vendor J", {
        "Quotation Ref": "J-QT-044", "Product Model": "Zen 14 Business", "Unit Price": "INR 63,000 per unit",
        "Bulk Discount": "10%", "Quantity Offered": "10,000 units", "Processor": "Intel Core i5",
        "RAM": "16 GB", "Storage": "256 GB SSD", "Warranty": "3 years",
        "Extended Support": "INR 2,000 per unit", "Annual Maintenance": "INR 1,500 per unit per year",
        "Delivery": "22 days", "Payment Terms": "Net 45 days", "SLA Response": "8 hours",
        "Replacement Policy": "Replacement within 5 days"}),
    ("vendor_k_quote.xlsx", "Vendor K", {
        "Quote No": "K-118", "Model": "Galaxy Book Biz", "Price per Unit (INR)": "60500",
        "Volume Discount": "6%", "Units Available": "6000", "CPU": "Intel Core i5", "Memory": "16 GB",
        "Disk": "512 GB SSD", "Standard Warranty": "3 years", "Extended Support Cost": "1500",
        "AMC per unit per year": "1300", "Lead Time": "24 days", "Payment": "Net 45 days",
        "Support Response Time": "8 hours", "Replacement": "Replacement within 5 days"}),
    ("vendor_l_quote.csv", "Vendor L", {
        "Quote Ref": "L-2026-9", "Model": "Premium X1 Carbon", "Unit Price": "72000", "Discount": "5%",
        "Quantity Offered": "10000", "Processor": "Intel Core i7", "RAM": "32 GB", "Storage": "1 TB SSD",
        "Warranty": "5 years onsite", "Extended Support": "Included", "Annual Maintenance": "Included",
        "Delivery": "15 days", "Payment Terms": "Net 60 days", "SLA Response": "4 hours",
        "Replacement Policy": "Next-business-day replacement"}),
]

# Past orders with each vendor. Vendor L is new: no history (a risk flag, never a rejection).
HISTORY = [
    ("Vendor A", 6, 93, 1.8), ("Vendor B", 4, 85, 2.6), ("Vendor C", 9, 96, 1.1), ("Vendor D", 3, 88, 2.9),
    ("Vendor E", 5, 90, 2.2), ("Vendor F", 2, 80, 4.5), ("Vendor G", 4, 91, 2.0), ("Vendor H", 7, 72, 2.4),
    ("Vendor I", 3, 89, 2.1), ("Vendor J", 5, 92, 1.9), ("Vendor K", 3, 90, 2.3),
]


def make_pdf(path, title, lines):
    """Write a small text PDF by hand (no extra library), one 'Label: value' per line."""
    text = ["BT /F1 16 Tf 50 790 Td (" + title + ") Tj ET"]
    for i, line in enumerate(lines):
        safe = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        text.append(f"BT /F1 11 Tf 50 {760 - i * 18} Td ({safe}) Tj ET")
    stream = "\n".join(text).encode("latin-1")
    objects = [b"<< /Type /Catalog /Pages 2 0 R >>",
               b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
               b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R "
               b"/Resources << /Font << /F1 5 0 R >> >> >>",
               b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
               b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, offsets = bytearray(b"%PDF-1.4\n"), []
    for n, obj in enumerate(objects, 1):
        offsets.append(len(out))
        out += f"{n} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    path.write_bytes(bytes(out))


def build_ess():
    quotes = ESS_DIR / "quotations"
    quotes.mkdir(parents=True, exist_ok=True)
    for old in quotes.iterdir():
        old.unlink()
    for file, vendor, fields in QUOTES:
        path = quotes / file
        if file.endswith(".pdf"):
            make_pdf(path, f"Quotation from {vendor} - Business Laptops",
                     [f"Vendor: {vendor}"] + [f"{k}: {v}" for k, v in fields.items()])
        else:
            frame = pd.DataFrame([("Vendor Name", vendor), *fields.items()], columns=["Field", "Value"])
            frame.to_excel(path, index=False) if file.endswith(".xlsx") else frame.to_csv(path, index=False)
    (ESS_DIR / "requirements.json").write_text(json.dumps(REQUIREMENTS, indent=2))
    pd.DataFrame(HISTORY, columns=["vendor", "past_orders", "on_time_delivery_pct", "defect_rate_pct"]) \
        .to_csv(ESS_DIR / "vendor_history.csv", index=False)


# ====================================================================================
# HSS: pharmacy claims
# ====================================================================================
# name, category, brand/generic, specialty, generic alternative exists, gross cost per fill (2025, 2026)
DRUGS = [
    ("Metformin", "Diabetes", "Generic", False, True, 12, 12),
    ("GLP-1 agonist", "Diabetes", "Brand", False, False, 900, 960),
    ("Insulin glargine", "Diabetes", "Brand", False, False, 450, 470),
    ("Atorvastatin", "Cardiovascular", "Generic", False, True, 10, 10),
    ("Statin (brand)", "Cardiovascular", "Brand", False, True, 280, 295),
    ("Inhaled corticosteroid", "Respiratory", "Brand", False, False, 260, 285),
    ("Sertraline", "Mental health", "Generic", False, True, 9, 9),
    ("SSRI (brand)", "Mental health", "Brand", False, True, 320, 335),
    ("Immunology biologic", "Specialty - Immunology", "Brand", True, False, 6000, 6400),
    ("Oral oncology agent", "Specialty - Oncology", "Brand", True, False, 9000, 9600),
    ("Amoxicillin", "Anti-infective", "Generic", False, True, 15, 15),
    ("Ibuprofen Rx", "Pain", "Generic", False, True, 12, 12),
]
# Per-year population settings. Diagnosis is NOT stored; only which drugs were dispensed.
YEARS = {
    2025: dict(diabetes=0.09, glp1_share=0.20, cardio=0.18, statin_brand=0.20, resp=0.08, mental=0.12,
               ssri_brand=0.15, glp1_rebate=0.20, specialty_y=0.30,
               diabetes_copay_cap=None),
    2026: dict(diabetes=0.13, glp1_share=0.55, cardio=0.18, statin_brand=0.20, resp=0.08, mental=0.13,
               ssri_brand=0.15, glp1_rebate=0.14, specialty_y=0.55,
               diabetes_copay_cap=35),
}
SPECIALTY_PATIENTS = {"Immunology biologic": (6, 12), "Oral oncology agent": (4, 7)}  # (2025, 2026)
NETWORK_MARKUP = {"Retail Network A": 1.00, "Retail Network B": 1.08, "Mail Order": 0.97,
                  "Specialty Pharmacy X": 1.00, "Specialty Pharmacy Y": 1.12}
SCALE = 1.0  # one factor for both years, set so the previous year is close to $1 million


def pseudonym(employee_number):
    return "EMP-" + hashlib.sha256(f"day8-salt-{employee_number}".encode()).hexdigest()[:8].upper()


def build_hss(scale=None):
    rng = np.random.default_rng(8)
    HSS_DIR.mkdir(parents=True, exist_ok=True)
    catalogue = {d[0]: d for d in DRUGS}

    # Enrolment: 800 employees in 2025; 40 leave and 120 join, so 880 in 2026
    people = []
    for n in range(1, 921):
        people.append({"employee_number": n, "employee_code": pseudonym(n),
                       "age_group": rng.choice(["18-29", "30-39", "40-49", "50-59", "60+"],
                                               p=[0.22, 0.30, 0.24, 0.17, 0.07]),
                       "plan": rng.choice(["PPO", "HDHP"], p=[0.6, 0.4]),
                       "enrolled_2025": int(n <= 800), "enrolled_2026": int(n > 40)})
    employees = pd.DataFrame(people)
    age_risk = {"18-29": 0.5, "30-39": 0.8, "40-49": 1.1, "50-59": 1.6, "60+": 2.0}

    rows = []

    def fill(emp, year, month, drug, cfg):
        name, category, kind, specialty, _, cost25, cost26 = catalogue[drug]
        if specialty:
            network = "Specialty Pharmacy Y" if rng.random() < cfg["specialty_y"] else "Specialty Pharmacy X"
        else:
            network = rng.choice(["Retail Network A", "Retail Network B", "Mail Order"], p=[0.5, 0.3, 0.2])
        gross = (cost25 if year == 2025 else cost26) * NETWORK_MARKUP[network] * rng.uniform(0.97, 1.03)
        if kind == "Generic":
            oop = min(10.0, gross)
        elif specialty:
            oop = min(0.10 * gross, 250.0)
        else:
            oop = min(0.20 * gross, 150.0)
        if category == "Diabetes" and cfg["diabetes_copay_cap"]:
            oop = min(oop, float(cfg["diabetes_copay_cap"]))  # plan design change in 2026
        rebate_rate = 0.0 if kind == "Generic" else cfg["glp1_rebate"] if name == "GLP-1 agonist" \
            else 0.05 if specialty else 0.10
        day = int(rng.integers(1, 28))
        rows.append({"claim_date": f"{year}-{month:02d}-{day:02d}", "employee_code": emp.employee_code,
                     "drug_name": name, "drug_category": category, "brand_generic": kind,
                     "specialty": specialty, "pharmacy_network": network, "quantity": 30, "days_supply": 30,
                     "drug_cost": gross, "member_oop": oop, "rebate": gross * rebate_rate})

    # Specialty patients are few, so their numbers are fixed rather than drawn at random.
    # 2025 patients who are still employed continue in 2026; new 2026 patients start during the year.
    specialty = {2025: {}, 2026: {}}
    for drug, (n25, n26) in SPECIALTY_PATIENTS.items():
        pool = employees[employees.enrolled_2025 == 1].employee_code.to_numpy()
        first = set(rng.choice(pool, n25, replace=False))
        specialty[2025][drug] = {code: 1 for code in first}
        stay = {c: 1 for c in first if c in set(employees[employees.enrolled_2026 == 1].employee_code)}
        pool26 = [c for c in employees[employees.enrolled_2026 == 1].employee_code if c not in first]
        new = rng.choice(pool26, n26 - len(stay), replace=False)
        specialty[2026][drug] = {**stay, **{c: int(rng.integers(2, 9)) for c in new}}

    for year, cfg in YEARS.items():
        for emp in employees[employees[f"enrolled_{year}"] == 1].itertuples():
            risk = age_risk[emp.age_group]
            chronic = []  # (drug, first month)
            if rng.random() < cfg["diabetes"] * risk:
                if rng.random() < cfg["glp1_share"]:
                    # 2026: many GLP-1 users start during the year, so spend ramps up month by month
                    start = 1 if year == 2025 or rng.random() < 0.45 else int(rng.integers(2, 11))
                    chronic.append(("GLP-1 agonist", start))
                else:
                    chronic.append(("Metformin", 1))
                if rng.random() < 0.15:
                    chronic.append(("Insulin glargine", 1))
            if rng.random() < cfg["cardio"] * risk:
                chronic.append(("Statin (brand)" if rng.random() < cfg["statin_brand"] else "Atorvastatin", 1))
            if rng.random() < cfg["resp"]:
                chronic.append(("Inhaled corticosteroid", 1))
            if rng.random() < cfg["mental"]:
                chronic.append(("SSRI (brand)" if rng.random() < cfg["ssri_brand"] else "Sertraline", 1))
            for drug in ("Immunology biologic", "Oral oncology agent"):
                if emp.employee_code in specialty[year][drug]:
                    chronic.append((drug, specialty[year][drug][emp.employee_code]))
            for drug, start in chronic:
                for month in range(start, 13):
                    if rng.random() < 0.88:  # adherence: some months are not refilled
                        fill(emp, year, month, drug, cfg)
            for _ in range(rng.poisson(0.9)):  # short acute prescriptions
                fill(emp, year, int(rng.integers(1, 13)), rng.choice(["Amoxicillin", "Ibuprofen Rx"]), cfg)

    claims = pd.DataFrame(rows).sort_values(["claim_date", "employee_code"]).reset_index(drop=True)
    if scale is None:  # one factor for both years, chosen so the previous year is about $1.0 million
        prev = claims[claims.claim_date < "2026"]
        scale = 1_000_000 / (prev.drug_cost - prev.member_oop - prev.rebate).sum()
    for col in ("drug_cost", "member_oop", "rebate"):
        claims[col] = (claims[col] * scale).round(2)
    claims["employer_paid"] = (claims.drug_cost - claims.member_oop).round(2)
    claims.insert(0, "claim_id", [f"CLM{n:06d}" for n in range(1, len(claims) + 1)])
    # The current year is still open: data runs to 30 November 2026, December is projected by the tools
    claims = claims[claims.claim_date < "2026-12-01"]
    claims.to_csv(HSS_DIR / "pharmacy_claims.csv", index=False)
    employees.drop(columns="employee_number").to_csv(HSS_DIR / "employee_benefits.csv", index=False)
    pd.DataFrame([{"drug_name": d[0], "drug_category": d[1], "brand_generic": d[2], "specialty": d[3],
                   "generic_alternative_available": d[4]} for d in DRUGS]) \
        .to_csv(HSS_DIR / "drug_catalogue.csv", index=False)
    (HSS_DIR / "savings_assumptions.json").write_text(json.dumps({
        "note": "Planning assumptions for savings estimates. Change them here; no code changes needed.",
        "generic_review_conversion_pct": 30,
        "specialty_network_steerage_pct": 50,
        "retail_network_steerage_pct": 40,
        "rebate_target": "previous_year_rate",
        "min_group_size": 11,
    }, indent=2))


def ensure_data():
    if not (ESS_DIR / "requirements.json").exists():
        build_ess()
    if not (HSS_DIR / "pharmacy_claims.csv").exists():
        build_hss()


if __name__ == "__main__":
    build_ess()
    build_hss()
    print(f"ESS: {len(QUOTES)} quotations in {ESS_DIR / 'quotations'}")
    c = pd.read_csv(HSS_DIR / "pharmacy_claims.csv")
    c["year"] = c.claim_date.str[:4]
    print("HSS net employer cost by year:",
          (c.employer_paid - c.rebate).groupby(c.year).sum().round(0).to_dict(), f"({len(c)} claims)")
