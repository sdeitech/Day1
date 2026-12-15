"""
Synthetic test dataset generator (all data is FAKE, for the exercise only).

Creates an organization archive spread across 5 different "source systems":

  data/sources/ehr_notes/        -> clinical notes (.txt)            [EHR]
  data/sources/lab_system/       -> lab reports (.json)              [LIS]
  data/sources/vitals_monitor/   -> vitals readings (.csv)           [bedside / OPD devices]
  data/sources/archive/          -> discharge summaries, referrals,
                                    imaging, admin records (.txt),
                                    patient master index (.json)     [records archive]
  data/sources/pharmacy/         -> medication lists (.json)         [pharmacy]
  data/users.json                -> staff directory with roles       [org directory]

Run:  python generate_data.py
"""

import csv
import json
import random
import shutil
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).parent / "data"
SRC = ROOT / "sources"
rng = random.Random(42)


# ---------------------------------------------------------------------------
# Staff directory (who can log in, and what they are allowed to see)
# ---------------------------------------------------------------------------
USERS = [
    {"user_id": "u_mehta", "name": "Dr. Anand Mehta", "role": "doctor", "app": "HSS",
     "department": "Cardiology", "assigned_patients": ["P001", "P002", "P003", "P006"]},
    {"user_id": "u_iyer", "name": "Dr. Lakshmi Iyer", "role": "doctor", "app": "HSS",
     "department": "General Medicine", "assigned_patients": ["P004", "P005", "P007", "P008"]},
    {"user_id": "u_anita", "name": "Nurse Anita Desai", "role": "nurse", "app": "HSS",
     "ward": "Cardiology"},
    {"user_id": "u_rahul", "name": "Nurse Rahul Verma", "role": "nurse", "app": "HSS",
     "ward": "General Medicine"},
    {"user_id": "u_karan", "name": "Karan Malhotra (Intern)", "role": "intern", "app": "HSS",
     "assigned_patients": []},
    {"user_id": "u_priya", "name": "Priya Menon", "role": "records_officer", "app": "ESS",
     "department": "Medical Records"},
    {"user_id": "u_sameer", "name": "Sameer Joshi", "role": "billing_staff", "app": "ESS",
     "department": "Billing & Insurance"},
]

# ---------------------------------------------------------------------------
# Patient master index
# ---------------------------------------------------------------------------
PATIENTS = [
    {"patient_id": "P001", "mrn": "MRN-100231", "name": "Ramesh Kumar", "age": 58, "gender": "M",
     "ward": "Cardiology", "attending": "Dr. Anand Mehta", "status": "Outpatient",
     "primary_diagnosis": "Essential hypertension (uncontrolled at presentation)",
     "allergies": ["Penicillin"], "blood_group": "B+"},
    {"patient_id": "P002", "mrn": "MRN-100245", "name": "Sunita Sharma", "age": 64, "gender": "F",
     "ward": "Cardiology", "attending": "Dr. Anand Mehta", "status": "Inpatient (admitted 2026-12-10, bed C-12)",
     "primary_diagnosis": "Heart failure with reduced ejection fraction (HFrEF)",
     "allergies": [], "blood_group": "O+"},
    {"patient_id": "P003", "mrn": "MRN-100267", "name": "Arjun Patel", "age": 45, "gender": "M",
     "ward": "General Medicine", "attending": "Dr. Anand Mehta", "status": "Outpatient",
     "primary_diagnosis": "Type 2 diabetes mellitus with obesity",
     "allergies": ["Sulfa drugs"], "blood_group": "A+"},
    {"patient_id": "P004", "mrn": "MRN-100289", "name": "Fatima Khan", "age": 71, "gender": "F",
     "ward": "General Medicine", "attending": "Dr. Lakshmi Iyer", "status": "Inpatient (admitted 2026-11-28, bed G-04)",
     "primary_diagnosis": "COPD (GOLD 3) with acute exacerbation",
     "allergies": ["Aspirin"], "blood_group": "AB+"},
    {"patient_id": "P005", "mrn": "MRN-100301", "name": "Vikram Singh", "age": 33, "gender": "M",
     "ward": "General Medicine", "attending": "Dr. Lakshmi Iyer", "status": "Discharged (2026-11-13)",
     "primary_diagnosis": "Community-acquired pneumonia (left lower lobe)",
     "allergies": [], "blood_group": "B-"},
    {"patient_id": "P006", "mrn": "MRN-100322", "name": "Meera Nair", "age": 52, "gender": "F",
     "ward": "Cardiology", "attending": "Dr. Anand Mehta", "status": "Outpatient (cardiac rehab)",
     "primary_diagnosis": "Post NSTEMI (Aug 2026), s/p PCI to LAD",
     "allergies": None, "blood_group": None},   # intentionally NOT recorded
    {"patient_id": "P007", "mrn": "MRN-100340", "name": "Anil Gupta", "age": 67, "gender": "M",
     "ward": "Nephrology", "attending": "Dr. Lakshmi Iyer", "status": "Outpatient",
     "primary_diagnosis": "Chronic kidney disease (diabetic nephropathy), stage 3b progressing to 4",
     "allergies": [], "blood_group": "O-"},
    {"patient_id": "P008", "mrn": "MRN-100356", "name": "Kavita Reddy", "age": 40, "gender": "F",
     "ward": "General Medicine", "attending": "Dr. Lakshmi Iyer", "status": "Outpatient",
     "primary_diagnosis": "Hypothyroidism (controlled)",
     "allergies": ["Latex"], "blood_group": "A-"},
]


# ---------------------------------------------------------------------------
# Text documents (notes, discharge summaries, referrals, imaging, admin)
# ---------------------------------------------------------------------------
def doc(folder, source_system, doc_id, patient_id, doc_type, author, dt, body, sensitivity="normal"):
    return {
        "folder": folder, "doc_id": doc_id, "patient_id": patient_id, "doc_type": doc_type,
        "source_system": source_system, "author": author, "date": dt,
        "sensitivity": sensitivity, "body": body.strip(),
    }


EHR = ("ehr_notes", "EHR - Clinical Notes")
ARC = ("archive", "Medical Records Archive")

DOCS = [
    # ---------------- P001 Ramesh Kumar (hypertension, IMPROVING) ----------------
    doc(*ARC, "REF-P001-2026-09-02", "P001", "referral_letter", "Dr. S. Rao, Sunrise Family Clinic", "2026-09-02", """
Referral to Cardiology OPD.
Mr. Ramesh Kumar, 58 years, has had persistently raised blood pressure (160-170/100-105 mmHg) on three
clinic visits over 6 weeks despite lifestyle advice. Complains of morning headaches. No chest pain.
Father had a stroke at 62. Kindly evaluate and manage. Known penicillin allergy (rash)."""),
    doc(*EHR, "NOTE-P001-2026-09-08", "P001", "clinical_note", "Dr. Anand Mehta", "2026-09-08", """
Initial cardiology consult.
History: Referred for uncontrolled hypertension. Morning headaches x 2 months. No chest pain, no breathlessness.
Exam: BP 168/102 mmHg, HR 92/min. No signs of heart failure. Fundus: grade I hypertensive changes.
Assessment: Stage 2 essential hypertension.
Plan: Start Amlodipine 5 mg once daily. Low-salt diet (<5 g/day), brisk walk 30 min daily.
Ordered lipid panel and renal function tests. Home BP monitoring advised. Follow-up in 4 weeks."""),
    doc(*EHR, "NOTE-P001-2026-10-06", "P001", "clinical_note", "Dr. Anand Mehta", "2026-10-06", """
Follow-up visit.
BP 152/94 mmHg - partial response to amlodipine 5 mg. Headaches less frequent.
Labs: LDL cholesterol 168 mg/dL (high). Creatinine 1.0 mg/dL, potassium 4.2 - normal.
Plan: Increase Amlodipine to 10 mg OD. Add Telmisartan 40 mg OD. Start Atorvastatin 20 mg at night.
Patient reports mild ankle swelling - likely amlodipine related, monitor. Review in 5 weeks."""),
    doc(*EHR, "NOTE-P001-2026-11-10", "P001", "nursing_note", "Nurse Anita Desai", "2026-11-10", """
Nursing follow-up (telephone + home BP log review).
Home BP log (last 14 days) average 140/88 mmHg. Patient taking all medicines regularly, no missed doses.
Mild ankle swelling persists, not worsening. Diet counselling reinforced. No headaches this week."""),
    doc(*EHR, "NOTE-P001-2026-12-08", "P001", "clinical_note", "Dr. Anand Mehta", "2026-12-08", """
Follow-up visit.
BP 132/84 mmHg - significant improvement from 168/102 at presentation. Headaches fully resolved.
Repeat lipid panel: LDL 118 mg/dL (down from 168). Renal function stable.
Assessment: Hypertension now well controlled on amlodipine 10 mg + telmisartan 40 mg. Dyslipidaemia improving.
Plan: Continue current medicines. Continue lifestyle measures. Next review in 3 months."""),
    doc(*ARC, "ADM-P001-2026", "P001", "admin_record", "Billing & Insurance Desk", "2026-09-08", """
Patient registration and billing record.
Payer: HealthSecure Insurance (policy HS-PL-778812), OPD cover.
OPD visits billed: 2026-09-08, 2026-10-06, 2026-12-08. Lab billing: lipid panel x2, renal panel x2.
Outstanding balance: INR 0."""),

    # ---------------- P002 Sunita Sharma (heart failure, DECLINING) ----------------
    doc(*EHR, "NOTE-P002-2026-09-15", "P002", "clinical_note", "Dr. Anand Mehta", "2026-09-15", """
Heart failure clinic review.
Known HFrEF (EF 35% in June 2026). NYHA class II. Weight 68 kg. No orthopnoea.
Medicines: Furosemide 40 mg OD, Sacubitril/Valsartan 49/51 mg BD, Bisoprolol 2.5 mg OD.
BNP 420 pg/mL. Sodium 136, creatinine 1.1.
Plan: Continue. Daily weight at home; report gain of >2 kg in 3 days. Review 5 weeks."""),
    doc(*EHR, "NOTE-P002-2026-10-20", "P002", "clinical_note", "Dr. Anand Mehta", "2026-10-20", """
Heart failure clinic review.
Increasing breathlessness on climbing one flight of stairs. Weight 70.5 kg (+2.5 kg). Mild pedal oedema.
BNP 690 pg/mL (up from 420).
Plan: Increase Furosemide to 60 mg OD. Fluid restriction 1.5 L/day. Echo ordered. Review 4 weeks."""),
    doc(*ARC, "ECHO-P002-2026-10-22", "P002", "imaging_report", "Dr. Pooja Rane, Cardiac Imaging", "2026-10-22", """
Transthoracic echocardiogram.
LV ejection fraction 30% (previous study June 2026: 35%). Global LV hypokinesia. Moderate mitral regurgitation.
Mildly dilated left atrium. No pericardial effusion.
Impression: Worsening LV systolic function compared with previous study."""),
    doc(*EHR, "NOTE-P002-2026-11-24", "P002", "nursing_note", "Nurse Anita Desai", "2026-11-24", """
Telephone follow-up.
Patient reports swelling of both ankles and needs 3 pillows to sleep (orthopnoea). Weight today 72.8 kg.
Adherent to medicines but finds fluid restriction difficult. Escalated to Dr. Mehta - advised to attend OPD urgently."""),
    doc(*EHR, "NOTE-P002-2026-12-10", "P002", "clinical_note", "Dr. Anand Mehta", "2026-12-10", """
Admission note - acute decompensated heart failure.
Worsening breathlessness at rest, orthopnoea, paroxysmal nocturnal dyspnoea. SpO2 89% on room air. Weight 74.5 kg.
Bilateral basal crackles, pedal oedema up to mid-shin. NYHA class III-IV.
Labs: BNP 1180 pg/mL, creatinine 1.6 mg/dL (up from 1.1), sodium 131 mmol/L (low).
Plan: Admit to Cardiology ward (bed C-12). IV Furosemide 40 mg BD. Oxygen to keep SpO2 > 92%.
Daily weights, strict intake/output, daily renal function and electrolytes. Hold Sacubitril/Valsartan while creatinine rising."""),
    doc(*ARC, "ADM-P002-2026", "P002", "admin_record", "Billing & Insurance Desk", "2026-12-10", """
Inpatient admission record.
Admitted 2026-12-10, Cardiology ward, bed C-12. Payer: Government Senior Citizen Health Scheme (ID GSCHS-55120).
Pre-authorisation approved for 7 days. Estimated cost INR 1,20,000."""),

    # ---------------- P003 Arjun Patel (diabetes, IMPROVING) ----------------
    doc(*EHR, "NOTE-P003-2026-09-05", "P003", "clinical_note", "Dr. Anand Mehta", "2026-09-05", """
Diabetes review.
Type 2 DM for 6 years. HbA1c 9.4% (poor control). Fasting glucose 212 mg/dL. Weight 92 kg, BMI 31.8.
On Metformin 1000 mg BD. Sulfa allergy noted.
Plan: Continue Metformin. Add Empagliflozin 10 mg OD. Dietitian referral. Retinopathy screening to be scheduled.
Review in 3 months with HbA1c."""),
    doc(*EHR, "NOTE-P003-2026-10-17", "P003", "dietitian_note", "Ms. Neha Kapoor, Dietitian", "2026-10-17", """
Dietitian consultation.
1800 kcal/day diabetic meal plan provided, reduced refined carbs and sugary drinks.
Patient has already lost 2 kg since September. Motivated. Walking 20 minutes daily."""),
    doc(*EHR, "NOTE-P003-2026-12-02", "P003", "clinical_note", "Dr. Anand Mehta", "2026-12-02", """
Diabetes review.
HbA1c 7.6% (down from 9.4%). Fasting glucose 138 mg/dL. Weight 87 kg (-5 kg). No hypoglycaemia episodes.
Foot examination normal. Retinopathy screening still NOT done - patient missed the appointment.
Plan: Continue Metformin + Empagliflozin. Re-book eye screening. Review in 3 months."""),

    # ---------------- P004 Fatima Khan (COPD, DECLINING) ----------------
    doc(*EHR, "NOTE-P004-2026-11-28", "P004", "clinical_note", "Dr. Lakshmi Iyer", "2026-11-28", """
Admission note - acute exacerbation of COPD.
Increasing breathlessness and productive cough x 5 days. SpO2 88% on room air, RR 24.
Known COPD GOLD 3, ex-smoker (40 pack-years). Aspirin allergy.
Plan: Admit (bed G-04). Nebulised Salbutamol + Ipratropium 6-hourly, Prednisolone 40 mg OD x 5 days,
Amoxicillin-Clavulanate 625 mg TDS. Controlled oxygen, target SpO2 88-92%. ABG ordered."""),
    doc(*EHR, "NOTE-P004-2026-12-05", "P004", "clinical_note", "Dr. Lakshmi Iyer", "2026-12-05", """
Progress note.
Slight improvement first 3 days, but worsening since 2026-12-03. New fever 37.9 C. WBC 13.6 (rising).
ABG: pCO2 58 mmHg (up from 52), pO2 54 mmHg - worsening type 2 respiratory failure.
Plan: Escalate antibiotic to Piperacillin-Tazobactam 4.5 g IV 8-hourly. Start BiPAP at night.
Chest X-ray ordered. Discuss goals of care with family."""),
    doc(*ARC, "CXR-P004-2026-12-06", "P004", "imaging_report", "Dr. Kiran Shah, Radiology", "2026-12-06", """
Chest X-ray (PA view).
Hyperinflated lungs consistent with COPD. NEW patchy consolidation in the right lower zone.
No pneumothorax. No pleural effusion.
Impression: Right lower lobe pneumonia superimposed on COPD."""),
    doc(*EHR, "NOTE-P004-2026-12-12", "P004", "nursing_note", "Nurse Rahul Verma", "2026-12-12", """
Nursing note (night shift).
On BiPAP overnight. SpO2 86-88% on 2 L oxygen when off BiPAP. RR 27/min. Appears fatigued, eating poorly.
Daughter informed of condition by Dr. Iyer. Fall-risk precautions in place."""),
    doc(*ARC, "ADM-P004-2026", "P004", "admin_record", "Billing & Insurance Desk", "2026-11-28", """
Inpatient admission record.
Admitted 2026-11-28, General Medicine ward, bed G-04. Payer: Self-pay with family deposit INR 50,000.
Running bill as of 2026-12-12: INR 1,85,400."""),

    # ---------------- P005 Vikram Singh (pneumonia, IMPROVED & discharged) ----------------
    doc(*EHR, "NOTE-P005-2026-11-03", "P005", "clinical_note", "Dr. Lakshmi Iyer", "2026-11-03", """
Admission note - community-acquired pneumonia.
Fever 39.4 C, productive cough, breathlessness x 4 days. RR 26, SpO2 90% RA, HR 112.
Chest X-ray: left lower lobe consolidation. CURB-65 score 1.
Plan: Admit. IV Ceftriaxone 2 g OD + oral Azithromycin 500 mg OD. Oxygen to SpO2 > 94%. Sputum culture sent."""),
    doc(*EHR, "NOTE-P005-2026-11-07", "P005", "clinical_note", "Dr. Lakshmi Iyer", "2026-11-07", """
Progress note.
Afebrile for 48 hours. SpO2 95% on room air, oxygen stopped. Cough improving.
Sputum culture: Streptococcus pneumoniae, sensitive to ceftriaxone. CRP falling.
Plan: Continue IV antibiotics until 2026-11-10 then switch to oral."""),
    doc(*ARC, "DS-P005-2026-11-13", "P005", "discharge_summary", "Dr. Lakshmi Iyer", "2026-11-13", """
Discharge summary.
Admitted 2026-11-03, discharged 2026-11-13. Diagnosis: Community-acquired pneumonia, left lower lobe (S. pneumoniae).
Course: Treated with IV Ceftriaxone + Azithromycin, switched to oral on day 8. Fever settled by day 3.
At discharge: Temp 36.8 C, SpO2 98% RA, WBC 9.1, CRP 12.
Discharge medicines: Amoxicillin-Clavulanate 625 mg TDS x 5 days, Paracetamol as needed.
Follow-up: OPD in 2 weeks with repeat chest X-ray."""),
    doc(*EHR, "NOTE-P005-2026-11-27", "P005", "clinical_note", "Dr. Lakshmi Iyer", "2026-11-27", """
Post-discharge follow-up.
Asymptomatic, back to work. Chest clear on auscultation.
Repeat chest X-ray ordered today - report awaited."""),
    doc(*ARC, "ADM-P005-2026", "P005", "admin_record", "Billing & Insurance Desk", "2026-11-13", """
Inpatient billing record.
Admission 2026-11-03 to 2026-11-13, General Medicine. Payer: CorpCare Group Insurance (employer policy CC-99231).
Final bill INR 96,750. Claim status: Settled on 2026-11-29."""),

    # ---------------- P006 Meera Nair (post-MI, STABLE, deliberately missing data) ----------------
    doc(*ARC, "DS-P006-2026-08-21", "P006", "discharge_summary", "Dr. Anand Mehta", "2026-08-21", """
Discharge summary.
Admitted 2026-08-17 with chest pain. Diagnosis: NSTEMI. Coronary angiogram: 90% proximal LAD stenosis.
Procedure: PCI with drug-eluting stent to LAD on 2026-08-18. Uncomplicated recovery.
Discharge medicines: Aspirin 75 mg OD, Ticagrelor 90 mg BD, Atorvastatin 80 mg OD, Metoprolol 25 mg BD, Ramipril 2.5 mg OD.
Follow-up: Cardiac rehab programme; cardiology OPD in 4 weeks."""),
    doc(*EHR, "NOTE-P006-2026-09-18", "P006", "clinical_note", "Dr. Anand Mehta", "2026-09-18", """
Post-MI follow-up.
No angina, no breathlessness. Started cardiac rehab (3 sessions/week). BP 124/78, HR 72.
Echo: LV ejection fraction 45%, mild anterior wall hypokinesia.
Plan: Continue all discharge medicines. Lipid panel to be done at 3 months."""),
    doc(*EHR, "NOTE-P006-2026-11-20", "P006", "clinical_note", "Dr. Anand Mehta", "2026-11-20", """
Post-MI follow-up.
Doing well, walking 3 km daily without symptoms. BP 122/76, HR 70. Tolerating medicines.
Lipid panel was ordered but patient has not yet given the sample.
Plan: Complete lipid panel. Continue dual antiplatelet therapy until August 2027."""),

    # ---------------- P007 Anil Gupta (CKD, DECLINING) ----------------
    doc(*EHR, "NOTE-P007-2026-09-12", "P007", "clinical_note", "Dr. Lakshmi Iyer", "2026-09-12", """
CKD review.
Diabetic nephropathy. eGFR 38 mL/min/1.73m2 (stage 3b). BP 150/90. Mild pedal oedema.
On Insulin glargine 18 units, Losartan 50 mg OD.
Plan: Tighten BP control, low-salt diet, avoid NSAIDs. Repeat renal panel in 2 months."""),
    doc(*EHR, "NOTE-P007-2026-11-14", "P007", "clinical_note", "Dr. Lakshmi Iyer", "2026-11-14", """
CKD review.
eGFR 29 (down from 38) - now stage 4. Potassium 5.4 (high). Increasing oedema. BP 158/94.
Plan: Low-potassium diet counselling. Add Furosemide 20 mg OD. Referral to nephrologist for
renal replacement therapy planning and AV fistula counselling."""),
    doc(*EHR, "NOTE-P007-2026-12-11", "P007", "clinical_note", "Dr. Lakshmi Iyer", "2026-12-11", """
CKD review.
eGFR 24, potassium 5.6, haemoglobin 9.9 g/dL - anaemia of CKD. BP 162/96 despite treatment.
Nephrology appointment confirmed for 2026-12-20.
Plan: Discuss erythropoiesis-stimulating agent with nephrology. Potassium binder considered."""),

    # ---------------- P008 Kavita Reddy (hypothyroid + RESTRICTED psych note) ----------------
    doc(*EHR, "NOTE-P008-2026-10-03", "P008", "clinical_note", "Dr. Lakshmi Iyer", "2026-10-03", """
General medicine review.
Hypothyroidism well controlled on Levothyroxine 75 mcg OD. TSH 2.1 mIU/L (normal).
Reports poor sleep and excessive worry for 3 months. Referred to psychiatry (internal referral)."""),
    doc(*EHR, "PSY-P008-2026-10-15", "P008", "psych_note", "Dr. Farhan Ali, Psychiatry", "2026-10-15", """
Psychiatry consultation (RESTRICTED - sensitive).
Diagnosis: Generalised anxiety disorder with secondary insomnia. No suicidal ideation.
Plan: Sertraline 50 mg OD. Cognitive behavioural therapy - 8 sessions. Review in 6 weeks.""",
        sensitivity="restricted"),
    doc(*ARC, "ADM-P008-2026", "P008", "admin_record", "Billing & Insurance Desk", "2026-10-03", """
Patient registration and billing record.
Payer: HealthSecure Insurance (policy HS-PL-901144). OPD visits billed: 2026-10-03, 2026-10-15."""),
]


# ---------------------------------------------------------------------------
# Lab reports (Lab Information System, JSON)
# ---------------------------------------------------------------------------
def lab(pid, dt, panel, ordered_by, results):
    rows = []
    for test, value, unit, lo, hi in results:
        flag = "H" if (hi is not None and value > hi) else "L" if (lo is not None and value < lo) else ""
        rows.append({"test": test, "value": value, "unit": unit,
                     "ref_low": lo, "ref_high": hi, "flag": flag})
    return {"report_id": f"LAB-{pid}-{dt}-{panel}", "patient_id": pid, "panel": panel,
            "collected_on": dt, "ordered_by": ordered_by,
            "laboratory": "Central Diagnostics Lab (LIS)", "results": rows}


LABS = [
    # P001
    lab("P001", "2026-09-09", "LIPID", "Dr. Anand Mehta", [
        ("Total cholesterol", 246, "mg/dL", 0, 200), ("LDL cholesterol", 168, "mg/dL", 0, 100),
        ("HDL cholesterol", 38, "mg/dL", 40, None), ("Triglycerides", 198, "mg/dL", 0, 150)]),
    lab("P001", "2026-09-09", "RENAL", "Dr. Anand Mehta", [
        ("Creatinine", 1.0, "mg/dL", 0.7, 1.3), ("Potassium", 4.2, "mmol/L", 3.5, 5.0),
        ("Sodium", 139, "mmol/L", 135, 145)]),
    lab("P001", "2026-12-05", "LIPID", "Dr. Anand Mehta", [
        ("Total cholesterol", 188, "mg/dL", 0, 200), ("LDL cholesterol", 118, "mg/dL", 0, 100),
        ("HDL cholesterol", 42, "mg/dL", 40, None), ("Triglycerides", 152, "mg/dL", 0, 150)]),
    lab("P001", "2026-12-05", "RENAL", "Dr. Anand Mehta", [
        ("Creatinine", 1.0, "mg/dL", 0.7, 1.3), ("Potassium", 4.4, "mmol/L", 3.5, 5.0),
        ("Sodium", 140, "mmol/L", 135, 145)]),
    # P002
    lab("P002", "2026-09-15", "HF", "Dr. Anand Mehta", [
        ("BNP", 420, "pg/mL", 0, 100), ("Creatinine", 1.1, "mg/dL", 0.6, 1.1),
        ("Sodium", 136, "mmol/L", 135, 145), ("Potassium", 4.3, "mmol/L", 3.5, 5.0)]),
    lab("P002", "2026-10-20", "HF", "Dr. Anand Mehta", [
        ("BNP", 690, "pg/mL", 0, 100), ("Creatinine", 1.3, "mg/dL", 0.6, 1.1),
        ("Sodium", 134, "mmol/L", 135, 145), ("Potassium", 4.5, "mmol/L", 3.5, 5.0)]),
    lab("P002", "2026-12-10", "HF", "Dr. Anand Mehta", [
        ("BNP", 1180, "pg/mL", 0, 100), ("Creatinine", 1.6, "mg/dL", 0.6, 1.1),
        ("Sodium", 131, "mmol/L", 135, 145), ("Potassium", 4.9, "mmol/L", 3.5, 5.0)]),
    # P003
    lab("P003", "2026-09-04", "DIABETES", "Dr. Anand Mehta", [
        ("HbA1c", 9.4, "%", 4.0, 5.6), ("Fasting glucose", 212, "mg/dL", 70, 100),
        ("Creatinine", 0.9, "mg/dL", 0.7, 1.3)]),
    lab("P003", "2026-09-04", "LIPID", "Dr. Anand Mehta", [
        ("Total cholesterol", 214, "mg/dL", 0, 200), ("LDL cholesterol", 132, "mg/dL", 0, 100),
        ("HDL cholesterol", 36, "mg/dL", 40, None), ("Triglycerides", 260, "mg/dL", 0, 150)]),
    lab("P003", "2026-12-01", "DIABETES", "Dr. Anand Mehta", [
        ("HbA1c", 7.6, "%", 4.0, 5.6), ("Fasting glucose", 138, "mg/dL", 70, 100),
        ("Creatinine", 0.9, "mg/dL", 0.7, 1.3)]),
    # P004
    lab("P004", "2026-11-28", "ABG", "Dr. Lakshmi Iyer", [
        ("pH", 7.36, "", 7.35, 7.45), ("pCO2", 52, "mmHg", 35, 45), ("pO2", 58, "mmHg", 80, 100)]),
    lab("P004", "2026-11-28", "CBC", "Dr. Lakshmi Iyer", [
        ("WBC", 9.8, "x10^9/L", 4.0, 11.0), ("Haemoglobin", 12.1, "g/dL", 12.0, 15.5),
        ("Platelets", 245, "x10^9/L", 150, 400)]),
    lab("P004", "2026-12-04", "ABG", "Dr. Lakshmi Iyer", [
        ("pH", 7.31, "", 7.35, 7.45), ("pCO2", 58, "mmHg", 35, 45), ("pO2", 54, "mmHg", 80, 100)]),
    lab("P004", "2026-12-04", "CBC", "Dr. Lakshmi Iyer", [
        ("WBC", 13.6, "x10^9/L", 4.0, 11.0), ("Haemoglobin", 11.6, "g/dL", 12.0, 15.5),
        ("Platelets", 262, "x10^9/L", 150, 400)]),
    # P005
    lab("P005", "2026-11-03", "CBC", "Dr. Lakshmi Iyer", [
        ("WBC", 18.2, "x10^9/L", 4.0, 11.0), ("CRP", 145, "mg/L", 0, 5), ("Haemoglobin", 14.2, "g/dL", 13.5, 17.5)]),
    lab("P005", "2026-11-07", "CBC", "Dr. Lakshmi Iyer", [
        ("WBC", 12.4, "x10^9/L", 4.0, 11.0), ("CRP", 48, "mg/L", 0, 5), ("Haemoglobin", 13.9, "g/dL", 13.5, 17.5)]),
    lab("P005", "2026-11-12", "CBC", "Dr. Lakshmi Iyer", [
        ("WBC", 9.1, "x10^9/L", 4.0, 11.0), ("CRP", 12, "mg/L", 0, 5), ("Haemoglobin", 14.0, "g/dL", 13.5, 17.5)]),
    # P006 - NO lipid panel on purpose (ordered but not done)
    lab("P006", "2026-09-17", "CARDIAC", "Dr. Anand Mehta", [
        ("Troponin I", 0.02, "ng/mL", 0, 0.04), ("Creatinine", 0.8, "mg/dL", 0.6, 1.1)]),
    # P007
    lab("P007", "2026-09-10", "RENAL", "Dr. Lakshmi Iyer", [
        ("eGFR", 38, "mL/min/1.73m2", 60, None), ("Creatinine", 1.9, "mg/dL", 0.7, 1.3),
        ("Potassium", 5.1, "mmol/L", 3.5, 5.0), ("Haemoglobin", 10.8, "g/dL", 13.5, 17.5)]),
    lab("P007", "2026-11-12", "RENAL", "Dr. Lakshmi Iyer", [
        ("eGFR", 29, "mL/min/1.73m2", 60, None), ("Creatinine", 2.3, "mg/dL", 0.7, 1.3),
        ("Potassium", 5.4, "mmol/L", 3.5, 5.0), ("Haemoglobin", 10.3, "g/dL", 13.5, 17.5)]),
    lab("P007", "2026-12-09", "RENAL", "Dr. Lakshmi Iyer", [
        ("eGFR", 24, "mL/min/1.73m2", 60, None), ("Creatinine", 2.6, "mg/dL", 0.7, 1.3),
        ("Potassium", 5.6, "mmol/L", 3.5, 5.0), ("Haemoglobin", 9.9, "g/dL", 13.5, 17.5)]),
    # P008
    lab("P008", "2026-10-01", "THYROID", "Dr. Lakshmi Iyer", [
        ("TSH", 2.1, "mIU/L", 0.4, 4.0), ("Free T4", 1.2, "ng/dL", 0.8, 1.8)]),
]


# ---------------------------------------------------------------------------
# Pharmacy medication lists
# ---------------------------------------------------------------------------
def rx(name, dose, freq, start, prescriber, end=None, note="", sensitivity="normal"):
    return {"medication": name, "dose": dose, "frequency": freq, "start_date": start,
            "end_date": end, "prescribed_by": prescriber, "note": note, "sensitivity": sensitivity}


MEH, IYER = "Dr. Anand Mehta", "Dr. Lakshmi Iyer"
MEDS = {
    "P001": [rx("Amlodipine", "5 mg", "once daily", "2026-09-08", MEH, "2026-10-06", "dose increased"),
             rx("Amlodipine", "10 mg", "once daily", "2026-10-06", MEH),
             rx("Telmisartan", "40 mg", "once daily", "2026-10-06", MEH),
             rx("Atorvastatin", "20 mg", "at night", "2026-10-06", MEH)],
    "P002": [rx("Furosemide", "40 mg", "once daily", "2026-06-10", MEH, "2026-10-20", "increased to 60 mg"),
             rx("Furosemide", "60 mg", "once daily", "2026-10-20", MEH, "2026-12-10", "switched to IV on admission"),
             rx("Furosemide (IV)", "40 mg", "twice daily", "2026-12-10", MEH),
             rx("Sacubitril/Valsartan", "49/51 mg", "twice daily", "2026-06-10", MEH, "2026-12-10", "on hold - rising creatinine"),
             rx("Bisoprolol", "2.5 mg", "once daily", "2026-06-10", MEH)],
    "P003": [rx("Metformin", "1000 mg", "twice daily", "2020-08-01", MEH),
             rx("Empagliflozin", "10 mg", "once daily", "2026-09-05", MEH)],
    "P004": [rx("Salbutamol + Ipratropium (nebulised)", "2.5 mg + 500 mcg", "6-hourly", "2026-11-28", IYER),
             rx("Prednisolone", "40 mg", "once daily", "2026-11-28", IYER, "2026-12-02", "5-day course completed"),
             rx("Amoxicillin-Clavulanate", "625 mg", "three times daily", "2026-11-28", IYER, "2026-12-05", "escalated"),
             rx("Piperacillin-Tazobactam (IV)", "4.5 g", "8-hourly", "2026-12-05", IYER),
             rx("Tiotropium inhaler", "18 mcg", "once daily", "2024-03-01", IYER)],
    "P005": [rx("Ceftriaxone (IV)", "2 g", "once daily", "2026-11-03", IYER, "2026-11-10"),
             rx("Azithromycin", "500 mg", "once daily", "2026-11-03", IYER, "2026-11-07"),
             rx("Amoxicillin-Clavulanate", "625 mg", "three times daily", "2026-11-13", IYER, "2026-11-18")],
    "P006": [rx("Aspirin", "75 mg", "once daily", "2026-08-21", MEH),
             rx("Ticagrelor", "90 mg", "twice daily", "2026-08-21", MEH, None, "continue until Aug 2027"),
             rx("Atorvastatin", "80 mg", "once daily", "2026-08-21", MEH),
             rx("Metoprolol", "25 mg", "twice daily", "2026-08-21", MEH),
             rx("Ramipril", "2.5 mg", "once daily", "2026-08-21", MEH)],
    "P007": [rx("Insulin glargine", "18 units", "at night", "2023-01-15", IYER),
             rx("Losartan", "50 mg", "once daily", "2024-05-02", IYER),
             rx("Furosemide", "20 mg", "once daily", "2026-11-14", IYER)],
    "P008": [rx("Levothyroxine", "75 mcg", "once daily (empty stomach)", "2025-02-10", IYER),
             rx("Sertraline", "50 mg", "once daily", "2026-10-15", "Dr. Farhan Ali", None,
                "psychiatry prescription", sensitivity="restricted")],
}


# ---------------------------------------------------------------------------
# Vitals (bedside monitor / OPD triage, CSV) - generated with clear trends
# ---------------------------------------------------------------------------
def d(s):
    return date.fromisoformat(s)


def weekly(start, n, step=7):
    return [d(start) + timedelta(days=i * step) for i in range(n)]


def daily(start, end):
    s, e = d(start), d(end)
    return [s + timedelta(days=i) for i in range((e - s).days + 1)]


VITAL_COLS = ["bp_systolic", "bp_diastolic", "heart_rate", "spo2", "temperature_c",
              "resp_rate", "weight_kg", "blood_glucose_mgdl"]

# (start, end, noise) per vital; None => not recorded for that patient
VITALS = {
    "P001": {"dates": weekly("2026-09-08", 14), "device": "OPD triage / home BP monitor",
             "bp_systolic": (168, 132, 3), "bp_diastolic": (102, 84, 2), "heart_rate": (92, 76, 3),
             "spo2": (97, 98, 0.5), "temperature_c": (36.8, 36.7, 0.1), "resp_rate": (16, 15, 1),
             "weight_kg": (84, 81, 0.3), "blood_glucose_mgdl": (110, 104, 4)},
    "P002": {"dates": weekly("2026-09-15", 12) + daily("2026-12-10", "2026-12-14"),
             "device": "Home HF monitor / Ward monitor (Cardiology)",
             "bp_systolic": (126, 108, 3), "bp_diastolic": (78, 66, 2), "heart_rate": (82, 106, 3),
             "spo2": (96, 89, 0.6), "temperature_c": (36.8, 36.9, 0.1), "resp_rate": (17, 25, 1),
             "weight_kg": (68, 74.5, 0.3), "blood_glucose_mgdl": (104, 112, 5)},
    "P003": {"dates": weekly("2026-09-05", 8, 14), "device": "OPD triage",
             "bp_systolic": (138, 128, 3), "bp_diastolic": (88, 82, 2), "heart_rate": (84, 78, 3),
             "spo2": (98, 98, 0.5), "temperature_c": (36.7, 36.7, 0.1), "resp_rate": (16, 16, 1),
             "weight_kg": (92, 87, 0.3), "blood_glucose_mgdl": (248, 142, 8)},
    "P004": {"dates": weekly("2026-10-03", 8) + daily("2026-11-28", "2026-12-14"),
             "device": "OPD triage / Ward monitor (General Medicine)",
             "bp_systolic": (132, 138, 4), "bp_diastolic": (80, 84, 3), "heart_rate": (86, 108, 3),
             "spo2": (93, 86, 0.6), "temperature_c": (36.9, 37.9, 0.15), "resp_rate": (20, 27, 1),
             "weight_kg": (58, 55.5, 0.3), "blood_glucose_mgdl": (118, 158, 8)},
    "P005": {"dates": daily("2026-11-03", "2026-11-13"), "device": "Ward monitor (General Medicine)",
             "bp_systolic": (112, 120, 3), "bp_diastolic": (70, 76, 2), "heart_rate": (112, 76, 3),
             "spo2": (90, 98, 0.6), "temperature_c": (39.4, 36.8, 0.15), "resp_rate": (26, 16, 1),
             "weight_kg": (74, 73, 0.2), "blood_glucose_mgdl": (126, 98, 5)},
    "P006": {"dates": weekly("2026-09-18", 7, 14), "device": "Cardiac rehab unit",
             "bp_systolic": (124, 122, 2), "bp_diastolic": (78, 76, 2), "heart_rate": (72, 70, 2),
             "spo2": (98, 98, 0.4), "temperature_c": (36.7, 36.7, 0.1), "resp_rate": (15, 15, 1),
             "weight_kg": (66, 65, 0.2), "blood_glucose_mgdl": None},   # NOT recorded
    "P007": {"dates": [d("2026-09-12"), d("2026-10-10"), d("2026-11-14"), d("2026-12-11")],
             "device": "OPD triage",
             "bp_systolic": (150, 162, 1), "bp_diastolic": (90, 96, 1), "heart_rate": (80, 84, 2),
             "spo2": (97, 96, 0.4), "temperature_c": (36.7, 36.8, 0.1), "resp_rate": (16, 17, 1),
             "weight_kg": (70, 73, 0.2), "blood_glucose_mgdl": (168, 182, 6)},
    "P008": {"dates": [d("2026-10-03"), d("2026-11-07"), d("2026-12-05")], "device": "OPD triage",
             "bp_systolic": (118, 116, 2), "bp_diastolic": (76, 74, 2), "heart_rate": (78, 74, 2),
             "spo2": (99, 99, 0.3), "temperature_c": (36.6, 36.6, 0.1), "resp_rate": (14, 14, 1),
             "weight_kg": (61, 61, 0.2), "blood_glucose_mgdl": (94, 92, 3)},
}

DECIMALS = {"temperature_c": 1, "weight_kg": 1, "spo2": 0}


def gen_vitals(pid, spec):
    dates = spec["dates"]
    n = len(dates)
    rows = []
    for i, dt in enumerate(dates):
        frac = i / (n - 1) if n > 1 else 0
        row = {"date": dt.isoformat(), "patient_id": pid}
        for col in VITAL_COLS:
            v = spec[col]
            if v is None:
                row[col] = ""
                continue
            a, b, noise = v
            val = a + (b - a) * frac + rng.uniform(-noise, noise)
            if col == "spo2":
                val = min(val, 100)
            dec = DECIMALS.get(col, 0)
            row[col] = round(val, dec) if dec else int(round(val))
        row["source_device"] = spec["device"]
        rows.append(row)
    return rows


# ---------------------------------------------------------------------------
def main():
    if SRC.exists():
        shutil.rmtree(SRC)
    for sub in ["ehr_notes", "lab_system", "vitals_monitor", "archive", "pharmacy"]:
        (SRC / sub).mkdir(parents=True, exist_ok=True)

    (ROOT / "users.json").write_text(json.dumps(USERS, indent=2), encoding="utf-8")
    (SRC / "archive" / "patient_master_index.json").write_text(json.dumps(PATIENTS, indent=2), encoding="utf-8")

    for dd in DOCS:
        header = "\n".join([
            f"document_id: {dd['doc_id']}",
            f"patient_id: {dd['patient_id']}",
            f"doc_type: {dd['doc_type']}",
            f"source_system: {dd['source_system']}",
            f"author: {dd['author']}",
            f"date: {dd['date']}",
            f"sensitivity: {dd['sensitivity']}",
        ])
        (SRC / dd["folder"] / f"{dd['doc_id']}.txt").write_text(f"{header}\n---\n{dd['body']}\n", encoding="utf-8")

    for rep in LABS:
        (SRC / "lab_system" / f"{rep['report_id']}.json").write_text(json.dumps(rep, indent=2), encoding="utf-8")

    for pid, meds in MEDS.items():
        payload = {"patient_id": pid, "pharmacy": "Hospital Pharmacy System", "as_of": "2026-12-14",
                   "medications": meds}
        (SRC / "pharmacy" / f"RX-{pid}.json").write_text(json.dumps(payload, indent=2), encoding="utf-8")

    for pid, spec in VITALS.items():
        rows = gen_vitals(pid, spec)
        with open(SRC / "vitals_monitor" / f"VITALS-{pid}.csv", "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=["date", "patient_id", *VITAL_COLS, "source_device"])
            w.writeheader()
            w.writerows(rows)

    n_files = sum(1 for _ in SRC.rglob("*") if _.is_file())
    print(f"Generated {n_files} source files for {len(PATIENTS)} patients and {len(USERS)} users in {SRC}")


if __name__ == "__main__":
    main()
