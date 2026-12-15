# 🚚 Freight Inquiry Extractor (ESS Agentic AI use case)

Turns an **unstructured shipping email** into **typed, validated, traceable JSON** that an agent can use safely.
It uses the same AI as the Day 1 booking agent: **Groq** (`openai/gpt-oss-120b`).

## 1. What problem does it solve?

Customers send freight inquiries as free-text emails, often messy or incomplete. Someone has to read each one and copy the details into a system. This tool does that automatically and **safely**:

- **Typed**: weight is a number in kg, hazardous is true/false, pickup date is `YYYY-MM-DD`.
- **Validated**: phone, PIN code, email and date are checked by code, not trusted from the AI.
- **Traceable**: every value comes with the **exact quote** from the email that it came from.
- **Safe**: if something is not clearly stated, it stays `null` and the tool asks the customer. It never guesses.

## 2. Fields extracted

| Field | Type | Mandatory |
|---|---|---|
| customer_name, company | text | name ✔ |
| phone, email | `+91XXXXXXXXXX`, email | at least one ✔ |
| origin_city, origin_pin | text, 6-digit PIN | city ✔ |
| destination_city, destination_pin | text, 6-digit PIN | city ✔ |
| commodity, package_count, package_type | text, number, text | commodity ✔ |
| weight | `{kg, as_written}` (tonnes/lb converted to kg) | ✔ |
| dimensions | `{length_cm, width_cm, height_cm}` (ft/in/m converted to cm) | |
| hazardous | true / false | ✔ |
| pickup_date | `YYYY-MM-DD` ("next monday" converted) | ✔ |
| vehicle_type | text | |
| insurance_required | true / false | |

## 3. How does it work?

```
Email text
   │
   ▼
1. Gate        → too short / empty? Reject straight away (no AI call)
   │
   ▼
2. AI (Groq)   → reads the email and returns every field as
                 {"value": ..., "evidence": "exact quote from the email"}
   │
   ▼
3. Grounding   → code checks the evidence quote is really in the email
                 (catches AI hallucinations), and that numbers like
                 weight/dimensions appear in the quote
   │
   ▼
4. Validation  → code checks formats (10-digit phone, 6-digit PIN, email,
                 date not in the past) and converts units (tonne→kg, ft→cm)
   │
   ▼
5. Decision    → COMPLETE    : all mandatory fields are present and valid
                 NEEDS_INFO  : something is missing or invalid → follow-up questions
                 REJECTED    : not a freight inquiry, or empty input
```

**Why the AI isn't trusted on its own:** the AI is great at reading messy text ("2.5 tonne", "next monday", "insurance nahi chahiye"). But it can make mistakes or invent things. So the AI only *reads*, and plain Python code *checks* every value. If a check fails, the value is dropped and the customer is asked again.

## 4. Files

| File / Folder | Purpose |
|---|---|
| `extract.py` | The extractor + command-line tool (plain Python, no extra libraries) |
| `server.py` | Web UI server (Python's built-in web server) |
| `static/index.html` | The web page |
| `samples/` | 5 example emails to test with |
| `results/` | JSON output is saved here (one file per email) |
| `.env` | Your `GROQ_API_KEY` (private, not committed to git) |
| `.gitignore` | Keeps `.env` and `results/` out of git |

## 5. How to run

**Step 1:** Make sure `.env` in this folder has your Groq key (get one at https://console.groq.com):
```
GROQ_API_KEY=your-key-here
```

**Step 2:** Go to the folder:
```bash
cd "Agentic Ai Session/Day1/Day2/freight_extractor"
```

**Step 3:** Run it on a sample email:
```bash
python3 extract.py samples/email_complete.txt
```

Or paste your own email (press `Ctrl+D` when done):
```bash
python3 extract.py
```

> No `pip install` needed.

### Web UI

```bash
python3 server.py
```
Then open **http://127.0.0.1:8001** in your browser. Press `Ctrl+C` in the terminal to stop the server.

On the page:
1. Click a sample (or paste your own email) and press **Extract**.
2. The **status** shows COMPLETE / NEEDS INFO / REJECTED.
3. **Questions to ask the customer** and **Issues** show what is missing or was rejected.
4. **Extracted fields** shows each value with its quote. ✔ means the quote was found in the email.
5. **Source trace** highlights every quote inside the email. Click a field row to see exactly where its value came from.
6. **JSON output** is the final record for the next agent.

## 6. Sample emails and results

| Sample | What it tests | Result |
|---|---|---|
| `email_complete.txt` | Everything is given | ✅ COMPLETE |
| `email_missing_fields.txt` | No weight, pickup date or hazard info | ⚠️ NEEDS_INFO, asks 3 questions |
| `email_messy.txt` | Hinglish, "2.5 tonne", "next monday", a 9-digit phone, PIN `302O17` (letter O) | ⚠️ NEEDS_INFO, converts units and date, drops the bad phone and PIN, asks again |
| `hazard_trap.txt` | "cleaning chemicals" but never says hazardous or not | ⚠️ NEEDS_INFO, does **not** guess, asks "Is the cargo hazardous?" |
| `not_freight.txt` | A job application email | ❌ REJECTED |

## 7. Example output (short)

```
 ⚠️  STATUS: NEEDS_INFO    (source: email_messy.txt)
 Field               Value                       Evidence (quote from email)
 weight *            kg=2500.0, as_written=2.5 t 2.5 tonne
 hazardous *         True                        flammable, oil based
 pickup_date *       2026-12-21                  next monday
 insurance_required  False                       insurance nahi chahiye

 Issues:
   - phone: '99250 1234' is not a valid 10-digit Indian mobile number - value dropped.
   - destination_pin: '302O17' is not a valid 6-digit PIN code - value dropped.

 Questions to ask the customer:
   ? What is your phone number or email?
   ? What is the PIN code of the delivery location?
```

The JSON file in `results/` has three main parts:
- `data`: the clean, typed values
- `trace`: the evidence quote for every value
- `follow_up_questions`: what to ask the customer next

## 8. Possible next steps

- Read emails straight from an inbox (Gmail / Outlook).
- Send the follow-up questions back to the customer automatically.
- Pass COMPLETE records to a pricing agent to generate a freight quote.
