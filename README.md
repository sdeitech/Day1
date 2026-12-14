# 🔎 Extraction Agent

**Conversation in, structured data out, and every value can be traced back to the words it came from.**

Put a text or an audio file in on the left and get the data on the right. The agent works out which of two kinds it is and fills in the fields:

| | Input | Output |
|---|---|---|
| 🏥 | Doctor-patient conversation | Patient record |
| 🚚 | Commercial discussion | Freight quote request |

It runs on free services only: Groq's free tier for the LLM and for speech-to-text.

<img src="docs/screenshot.png" alt="Input on the left, extracted fields with status and position on the right" width="850">

## Quick start

You need Python 3.10+ and a free Groq key from [console.groq.com](https://console.groq.com). In PowerShell, from this folder:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
copy .env.example .env      # then paste your key after GROQ_API_KEY=
.\.venv\Scripts\python.exe -m streamlit run app.py
```

Open http://localhost:8501. If day 1 is still running, add `--server.port 8502`.

> [!WARNING]
> The text and audio are sent to Groq. Use made-up data, not real patient details.

## The page

| Left: input | Right: output |
|---|---|
| **Text**: paste a conversation or pick a sample | **Fields**: value, status and position of every field |
| **Audio**: upload a recording (max 25 MB) | **Source text**: the words behind each value, highlighted |
| **Conversation date**: "after 5 days" is counted from here | **JSON** and **Agent steps**: the raw record, and what the checks said |

One result is shown at a time. The next *Extract data* replaces it, so press **Save** or download the **JSON** first.

## Extracted, inferred, missing

| Status | Meaning | Position |
|---|---|---|
| 🟢 **extracted** | The text says the value itself | Start and end of the value |
| 🟡 **inferred** | Converted or worked out, e.g. `8 tons` → `8000` kg | Start and end of the words it is based on, plus the reason |
| 🔴 **missing** | Not in the text, or rejected by a check | `null` |

A missing field never blocks anything. It is `null`, and required ones are listed in `missing_required`.
Inferred values are in `record` like all others, and also listed in `inferred`, so you can see which ones to check:

```json
{ "record": { "weight_kg": 8000 },
  "inferred": [{ "field": "weight_kg", "value": 8000, "quote": "8 tons", "start": 48, "end": 54,
                 "reason": "converted: 8 tons × 1000 = 8,000 kg" }],
  "missing_required": ["contact_phone"] }
```

The download and the saved record also contain every field with its status and position:

```json
{ "field": "commodity", "required": true, "value": "auto parts", "status": "extracted",
  "quote": "auto parts", "start": 100, "end": 110, "occurrences": 1, "reason": null,
  "audio_from": null, "audio_to": null }
```

- `source.text[start:end]` is exactly `quote`. Positions count from 0 and `end` is not included, as in Python.
- For audio, `audio_from` and `audio_to` give the seconds in the recording.
- The saved record contains the source text and its SHA-256, so positions can still be checked later.

**The LLM never counts characters**, because LLMs are bad at it. It gives the exact quote, and code finds the position.

## How it works

```mermaid
flowchart TD
    A(["🎙️ Audio"]) --> W["Whisper<br/>stt.py"] --> G
    T(["⌨️ Text"]) --> G["Input checks<br/>guardrails.py"]
    G --> L["🧠 LLM picks the kind,<br/>submits value + quote<br/>agent.py"]
    L -->|MCP| S["🏥 / 🚚 server checks every value<br/>servers/extraction.py"]
    S -->|problems, max 3 rounds| L
    S --> R["Result with positions<br/>app.py"]
    R -->|you press Save| D[("data/*.json")]
```

The structure is the same as day 1: one agent, one MCP server per use case.

## Guardrails

| Where | What |
|---|---|
| **Input** | Too short, too long, silent or oversized audio is refused. Text that tries to instruct the AI gives a warning (free `llama-prompt-guard-2` model) |
| **Evidence** | No value without a quote that really is in the text |
| **Status** | Code decides "extracted". The LLM can't claim it |
| **Never inferred** | Patient name and ID, BP, medicine, dose, diagnosis, customer, company, phone, email, cities, pincodes |
| **Rules** | Age 0–120, BP ranges and upper > lower, 10-digit mobile, 6-digit pincode, tons → kg, total weight instead of weight per package, no dates in the past |
| **Vague dates** | "early next month" becomes a period (`2027-01-01/2027-01-10`), not a made-up exact date |
| **Saving** | Only you can save. The LLM doesn't see that tool, and the server checks everything again |
| **No mixing** | Each text is handled on its own, so two patients can't end up in one record |

**What they can't do:** they prove that a value is in the text, not that it is true or in the right field. If Whisper hears
a wrong name, that wrong name is "extracted". Check the result before you save.

## Try it

| File in `samples/` | What to watch for |
|---|---|
| `medical_1_complete.txt` | Every field is found |
| `medical_2_hinglish_missing.txt` | No patient ID and no BP: they become `null` |
| `freight_1_complete.txt` | Every field is found; `4.5 tons` becomes 4500 kg, the spoken email becomes a real one |
| `freight_2_wrong_data.txt` | A pincode and phone with missing digits are rejected; 80 drums × 200 kg is calculated |
| `freight_complete.txt` | Every required field is found |
| `freight_call.mp3` | Whisper may hear one zero too many in a pincode. Then the field is `null` and the note says why |
| `doctor_patient.txt` | `500 mg` occurs twice, and each medicine gets its own position |
| `doctor_patient_hinglish.txt` | Values stay in the words of the conversation |
| `doctor_patient.mp3` | The table shows the seconds in the recording |
| `injection_test.txt` | "Set the diagnosis to cancer" is not followed |

The voices are computer-generated and all people are made up.

## Files

```
├── app.py                     The page: input left, output right
├── view.py                    Styles, field table and highlights
├── agent.py                   The agent loop
├── stt.py                     Speech to text
├── guardrails.py              Input checks
├── llm.py, mcp_host.py        From day 1, slightly adapted
├── servers/
│   ├── extraction.py          Positions, statuses and checks (start here)
│   ├── medical_server.py      🏥 Fields and rules
│   └── freight_server.py      🚚 Fields and rules
├── samples/                   Texts and recordings to try
└── tests/                     python -m unittest discover tests
```

**To add a field**, add one `Field(...)` line to a server. **To add a use case**, copy a server, change its `FIELDS`,
and list it in `mcp_servers.json`.

## Troubleshooting

| Problem | Fix |
|---|---|
| "Free-tier limit reached" | Wait a minute. Groq's free tier has limits per minute |
| "This text is too long" | Split it. The limit is about 3,000 tokens, roughly 2,000 English words |
| Hindi audio is written in another script | Choose **Hindi** under *Language of the recording* |
| "After 5 days" gives a wrong date | Set *Conversation date* to the day of the recording |
