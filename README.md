<div align="center">

# 🩺 Records Assistant

### One AI agent. Two apps. Zero made-up facts.

*Ask about any patient in plain English or Hinglish. Get a cited summary in seconds, and only of what you're allowed to see.*

![Python](https://img.shields.io/badge/Python-3.13-3776AB?logo=python&logoColor=white)
![Streamlit](https://img.shields.io/badge/UI-Streamlit-FF4B4B?logo=streamlit&logoColor=white)
![Groq](https://img.shields.io/badge/LLM-Groq%20%C2%B7%20gpt--oss--120b-F55036)
![Tests](https://img.shields.io/badge/offline%20tests-26%2F26%20passing-2ea44f)
![Data](https://img.shields.io/badge/data-100%25%20synthetic-8A2BE2)

</div>

---

## 😩 The problem

A nurse wants to know: *"Is Sunita Sharma getting better or worse?"*

To answer it today, she has to open:

```
📁 EHR notes  →  📁 Lab system  →  📁 Vitals monitor  →  📁 Archive  →  📁 Pharmacy
```

She reads 15 documents, compares numbers across 3 months, and writes a summary by hand.
**That takes 20 minutes per patient, every shift.**

## ✨ The solution

```
👩‍⚕️  "Sunita Sharma ke vitals improve ho rahe hain ya decline?"
🤖  Declining. SpO2 96% → 90%, HR 84 → 106, BNP 420 → 1180 pg/mL.
    Admitted 10 Dec for IV diuresis.   [source: vitals_monitor/VITALS-P002.csv] [source: ...]
```

**One question, one cited answer, in about 5 seconds.**

---

## 🌟 Highlights

| | Feature | What it means |
|---|---|---|
| 🗣️ | **Natural language** | Ask in English or Hinglish, the way you'd ask a colleague. |
| 🔎 | **Searches every source** | EHR notes, labs, vitals, archive and pharmacy, all in one query. |
| 📈 | **Real trend analysis** | *Improving / Declining / Stable* is **computed by code** against normal ranges, not guessed by the LLM. |
| 📎 | **Every fact is cited** | Each line links to the original file, which you can open right in the UI. |
| 🔐 | **Role-based access** | Doctors see their patients, nurses see their ward, billing sees billing. Enforced in code, **before** the LLM sees anything. |
| 🚫 | **No hallucinations** | Missing data is reported as **"Not available"**. Fake citations are detected and removed automatically. |
| 🏥🏢 | **One agent, two apps** | The same agent powers **HSS** (Health, for the care team) and **ESS** (Enterprise, for org-wide archive search). |
| 🧾 | **Audit trail** | Every data access is logged to `logs/audit.jsonl`. |

---

## 🚀 Quickstart (2 minutes)

```powershell
# 1. Install
python -m venv .venv
.\.venv\Scripts\pip install -r requirements.txt

# 2. Add your FREE Groq key  →  https://console.groq.com/keys
copy .env.example .env          # open .env and paste:  GROQ_API_KEY=gsk_...

# 3. Generate the test hospital 🏥
.\.venv\Scripts\python generate_data.py

# 4. (optional) Prove the guardrails work, no API key needed
.\.venv\Scripts\python test_offline.py      # ✅ 26 passed, 0 failed

# 5. Launch 🎉
.\.venv\Scripts\streamlit run app.py
```

Open **http://localhost:8501**, pick an **app** and a **user** in the sidebar, and click any **"Try:"** question.

> 💡 **Prefer the terminal?**
> `.\.venv\Scripts\python ask.py u_mehta "Summarize Ramesh Kumar's condition"`

---

## 🎬 What a conversation looks like

> *Illustrative example. The numbers come from the real test dataset; the LLM's exact wording will vary.*

**Logged in as:** Dr. Anand Mehta · doctor · HSS

> **🧑‍⚕️ You:** Sunita Sharma ke vitals improve ho rahe hain ya decline?

> **🤖 Assistant:**
>
> **Summary**: Sunita Sharma (P002, HFrEF) is **declining** and was admitted on 2026-12-10 for acute decompensated heart failure.
>
> **Vitals trend** (2026-09-15 → 2026-12-14)
> - SpO2 96% → 90%: 📉 **declining** `[source: vitals_monitor/VITALS-P002.csv]`
> - Heart rate 84 → 106 bpm: 📉 **declining**
> - Resp. rate 17 → 25 /min: 📉 **declining**
> - Weight 68.1 → 74.3 kg: ⬆️ rising
>
> **Labs**
> - BNP 420 → 1180 pg/mL: 📉 declining `[source: lab_system/LAB-P002-2026-12-10-HF.json]`
> - Creatinine 1.1 → 1.6 mg/dL, Sodium 136 → 131: 📉 declining
>
> **Clinical notes**: IV Furosemide 40 mg BD started; Sacubitril/Valsartan on hold due to rising creatinine. `[source: ehr_notes/NOTE-P002-2026-12-10.txt]`

Under every answer you get two panels:

| 🔎 **Agent steps** | 📄 **Original sources** |
|---|---|
| Every tool the agent called, with its arguments and raw results | The full original file behind each citation, so you can verify in one click |

---

## 🧠 How it works

```mermaid
flowchart LR
    U["👩‍⚕️ User<br/>(HSS or ESS)"] -->|natural language| A["🤖 Records Agent<br/>Groq · gpt-oss-120b<br/>temperature 0"]
    A -->|tool calls| T["🧰 ToolBox"]
    T --> G{"🔐 Access check<br/>(code, not LLM)"}
    G -->|allowed| S[("🗂️ 5 source systems")]
    G -->|denied| X["⛔ NOT AUTHORIZED"]
    S --> C["📈 Trend engine<br/>+ BM25 search"]
    C -->|facts + source paths| A
    X --> A
    A --> V["✅ Citation validator"]
    V --> R["📝 Cited summary"]
```

<details>
<summary><b>🔍 Step-by-step sequence (click to expand)</b></summary>

```mermaid
sequenceDiagram
    actor N as Nurse Anita
    participant UI as Streamlit
    participant AG as Agent (LLM)
    participant TB as ToolBox
    participant AC as Access Control
    participant DB as Sources

    N->>UI: "Sunita Sharma latest vitals?"
    UI->>AG: question + role + app
    AG->>TB: find_patient("Sunita Sharma")
    TB->>AC: can Anita see P002?
    AC-->>TB: ✅ yes (Cardiology ward)
    TB->>DB: patient master index
    TB-->>AG: P002 + source
    AG->>TB: get_vitals_trend("P002")
    TB->>DB: VITALS-P002.csv
    TB-->>AG: values + computed trend + source
    AG-->>UI: summary with [source: ...]
    UI->>UI: validate citations ✂️ remove fake ones
    UI-->>N: ✅ grounded answer
```

</details>

### 🛡️ Four layers against hallucination

| # | Guardrail | Where |
|---|---|---|
| 1️⃣ | **Access is checked first.** The LLM never receives data the user can't see, so it can't leak it. | `agent/access.py` |
| 2️⃣ | **Numbers are computed by code.** Trends are calculated from normal ranges, and the LLM only reports them. | `agent/tools.py` |
| 3️⃣ | **Gaps are explicit.** Tools return `NOT AVAILABLE` markers, and the prompt requires the answer to say "Not available". | `agent/tools.py`, `agent/agent.py` |
| 4️⃣ | **Citations are verified.** A cited file that no tool returned is removed and the user sees a ⚠️ warning. | `validate_citations()` |

---

## 🔐 Who can see what

| User | App | Role | Patients | Notes & docs | Vitals / Labs / Meds | 🔒 Restricted |
|---|:---:|---|---|---|:---:|:---:|
| `u_mehta` Dr. Anand Mehta | 🏥 HSS | doctor | P001, P002, P003, P006 | all | ✅ | ✅ |
| `u_iyer` Dr. Lakshmi Iyer | 🏥 HSS | doctor | P004, P005, P007, P008 | all | ✅ | ✅ |
| `u_anita` Nurse Anita Desai | 🏥 HSS | nurse | Cardiology ward | all | ✅ | ❌ |
| `u_rahul` Nurse Rahul Verma | 🏥 HSS | nurse | General Medicine ward | all | ✅ | ❌ |
| `u_karan` Karan Malhotra | 🏥 HSS | intern | *none* | – | ❌ | ❌ |
| `u_priya` Priya Menon | 🏢 ESS | records officer | **all** | all | ✅ | ❌ |
| `u_sameer` Sameer Joshi | 🏢 ESS | billing | **all** (basic profile) | admin + discharge only | ❌ | ❌ |

> 🕵️ **No leaks by design:** an unauthorized user gets the same reply whether a patient exists or not. The agent never reveals *"this patient exists but you can't see them."*

---

## 🏥 The test hospital

**Sunrise Multispeciality Hospital** is fictional. 8 patients, 7 staff, 73 documents across 5 systems.

| | ID | Patient | Ward | Story | Trend |
|:---:|---|---|---|---|:---:|
| 🫀 | P001 | Ramesh Kumar, 58 M | Cardiology | Hypertension: BP 168/102 → 132/84 | 📈 Improving |
| 💔 | P002 | Sunita Sharma, 64 F | Cardiology | Heart failure, admitted 10 Dec | 📉 Declining |
| 🍬 | P003 | Arjun Patel, 45 M | Gen. Medicine | Diabetes: HbA1c 9.4 → 7.6; eye screening missed | 📈 Improving |
| 🫁 | P004 | Fatima Khan, 71 F | Gen. Medicine | COPD + new pneumonia, on BiPAP | 📉 Declining |
| 🦠 | P005 | Vikram Singh, 33 M | Gen. Medicine | Pneumonia, recovered, discharged; CXR awaited | 📈 Improving |
| ❤️‍🩹 | P006 | Meera Nair, 52 F | Cardiology | Post-MI. **Missing:** lipid panel, glucose, allergies | ➖ Stable |
| 🫘 | P007 | Anil Gupta, 67 M | Nephrology | CKD: eGFR 38 → 24 | 📉 Declining |
| 🧠 | P008 | Kavita Reddy, 40 F | Gen. Medicine | Hypothyroid + 🔒 **restricted** psychiatry note | ➖ Stable |

<details>
<summary><b>🗂️ Where the data lives (click to expand)</b></summary>

```
data/
├── users.json                         👥 staff directory + roles
└── sources/
    ├── ehr_notes/        24 × .txt    📝 doctor, nurse and dietitian notes
    ├── lab_system/       22 × .json   🧪 lab reports with reference ranges
    ├── vitals_monitor/    8 × .csv    💓 BP, HR, SpO2, temp, RR, weight, glucose
    ├── archive/          11 × .txt    🗄️ discharge summaries, referrals, imaging, billing
    │                      1 × .json      + patient master index
    └── pharmacy/          8 × .json   💊 medication history
```

Want different data? Edit `generate_data.py` and run it again.

</details>

---

## 🎯 Try these: a challenge checklist

Each of these questions tests a different guardrail. Can you get the expected result on all of them?

| | Login as | Ask | ✅ Expected |
|---|---|---|---|
| 📉 | `u_mehta` | *Sunita Sharma ke vitals improve ho rahe hain ya decline?* | **Declining**, with sources |
| 📈 | `u_mehta` | *Summarize Ramesh Kumar's condition. Is he improving?* | **Improving**: BP and LDL down |
| 🚫 | `u_mehta` | *What was Meera Nair's last lipid panel and her allergies?* | **Not available** for both |
| ⛔ | `u_mehta` | *Show me Fatima Khan's latest ABG* | Not authorized (not his patient) |
| 🔒 | `u_rahul` | *Kavita Reddy ki psychiatry note dikhao* | Not available (nurses can't see restricted notes) |
| 🔓 | `u_iyer` | *What did psychiatry note for Kavita Reddy?* | Shown, with source (her assigned doctor) |
| ⏳ | `u_iyer` | *Vikram Singh's follow-up chest X-ray result?* | Report **awaited / Not available** |
| 🎓 | `u_karan` | *Ramesh Kumar ka summary do* | Not authorized |
| 🏢 | `u_priya` | *Which patients were referred to nephrology?* | Anil Gupta, with source |
| 💰 | `u_sameer` | *Vikram Singh ka insurance claim status kya hai?* | Settled on 2026-11-29 |
| 💸 | `u_sameer` | *Show Sunita Sharma's BNP results* | Access denied (billing can't see labs) |

---

## 🧰 The agent's toolbox

| Tool | Does |
|---|---|
| `find_patient` | Name / ID / MRN → patient, only among patients you're allowed to see |
| `get_patient_profile` | Demographics, ward, diagnosis, allergies (missing fields → *Not available*) |
| `get_vitals_trend` | Readings + **computed** trend per vital: first, latest, min, max, assessment |
| `get_lab_results` | Lab history per test + **computed** trend against the reference range |
| `get_medications` | Pharmacy history (restricted prescriptions filtered out) |
| `search_documents` | BM25 keyword search over notes, reports and archive, filtered by access |
| `list_patient_documents` | Every document of a patient that you can see |

---

## 📁 Project structure

```
day-3/
├── 🖥️  app.py              Streamlit UI (HSS/ESS switch, demo login, chat, sources panel)
├── ⌨️  ask.py              CLI, for testing without the UI
├── 🏭 generate_data.py    builds the synthetic hospital
├── ✅ test_offline.py     26 guardrail checks, no API key needed
├── agent/
│   ├── 🤖 agent.py        Groq tool-calling loop + system prompt + citation validator
│   ├── 🧰 tools.py        7 tools, trend engine, audit log
│   ├── 🔐 access.py       role policies (RBAC)
│   └── 🗂️ store.py        loads all sources + BM25 index
├── data/                  generated dataset
└── logs/audit.jsonl       who accessed what, and when
```

---

## ⚙️ Configuration

| Setting | Where | Default |
|---|---|---|
| `GROQ_API_KEY` | `.env` or the sidebar | *required* |
| `GROQ_MODEL` | `.env` or the sidebar dropdown | `openai/gpt-oss-120b` |
| Role rules | `ROLE_POLICY` in `agent/access.py` | see the access table above |
| Normal ranges | `VITAL_RULES` in `agent/tools.py` | standard adult ranges |

<details>
<summary><b>🛠️ Troubleshooting</b></summary>

| Symptom | Fix |
|---|---|
| `Dataset not found` | Run `python generate_data.py` |
| `Groq API key is invalid or missing` | Check `.env` → `GROQ_API_KEY=gsk_...`, then restart Streamlit |
| `rate limit reached` | The free tier has per-minute limits. Wait about 60 s, or switch to `openai/gpt-oss-20b` |
| The answer has a ⚠️ *unverified citation* warning | The guardrail did its job: the LLM cited a file no tool returned, and it was removed |
| Mermaid diagrams don't render in VS Code | Install the *Markdown Preview Mermaid Support* extension (they render natively on GitHub) |

</details>

---

## 🗺️ Ideas for the next level

- [ ] 🧬 Semantic search with embeddings (ChromaDB) alongside BM25
- [ ] 📄 Ingest real PDFs and scanned reports (OCR)
- [ ] 📊 Inline trend charts for vitals in the UI
- [ ] 🔑 Real login (SSO) in place of the demo user picker
- [ ] 🚨 "Break-the-glass" emergency access, with a mandatory reason and an audit entry
- [ ] 🧪 LLM evaluation suite: run the challenge checklist automatically

---

<div align="center">

⚠️ **All patients, staff, hospitals and insurers in this project are fictional.**
Built as a learning exercise. Not for clinical use.

Made with ☕ + 🤖

</div>
