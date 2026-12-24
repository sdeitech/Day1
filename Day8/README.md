# Day 8: Agentic AI for Business Decision Intelligence (ESS + HSS)

> We are not building AI just to answer questions. We are building agents that investigate business problems,
> use actual data, run calculations, and recommend actions with evidence.

One main **Business Intelligence Agent** reads the request and hands it to one of two specialist agents. Each
specialist plans its own investigation, calls Python tools, reads each result, and decides the next step. Python
does every calculation, status and rejection. The LLM plans the work and explains the results.

| Use case | Specialist agent | Question it answers |
|---|---|---|
| ESS | Supplier Evaluation Agent | Which of 12 laptop vendors gives the best commercial and technical value, and why were the others rejected? |
| HSS | Pharmacy Benefit Analytics Agent | Why did pharmacy spend rise from about $1.0M to $2.1M, and what can be done about it? |

## Run

```bash
cd Day1/Day8
python3 -m venv .venv                       # first time only
.venv/bin/pip install -r requirements.txt   # first time only

.venv/bin/python main.py          # web page: http://127.0.0.1:8008
.venv/bin/python main.py cli      # terminal
.venv/bin/python test_tools.py    # checks on the calculations and guardrails (no LLM needed)
.venv/bin/python generate_data.py # rebuild the synthetic data (same seed, same numbers)
```

**LLM:** the existing Groq key is reused. `main.py` reads `Day8/.env` first, then falls back to `Day4/.env`
(`GROQ_API_KEY`, model `openai/gpt-oss-120b`). To use Azure OpenAI instead, put `AZURE_OPENAI_ENDPOINT`,
`AZURE_OPENAI_API_KEY` and `AZURE_OPENAI_DEPLOYMENT` (and optionally `AZURE_OPENAI_API_VERSION`) in `Day8/.env`.
No other code changes are needed. Day 4 uses ports 8003 and 8004; Day 8 uses **8008**.

## Architecture

```text
                       User question (web page :8008 or terminal)
                                       |
                    Guardrails in code (clinical decisions, employee IDs, purchase orders)
                                       |
                        Business Intelligence Agent  (LLM: picks the use case, hands off)
                       /                                            \
      Supplier Evaluation Agent (ESS)                  Pharmacy Benefit Analytics Agent (HSS)
      LLM plans -> calls tool -> reads result          LLM plans -> calls tool -> reads result
              -> next tool ... -> explains                     -> next tool ... -> explains
                      |                                                 |
      ess_tools.py  (pure Python)                      hss_tools.py  (pandas, NumPy, scikit-learn)
      quotations PDF / XLSX / CSV                      pharmacy claims, enrolment, drug catalogue
      requirements.json (configurable rules)           savings_assumptions.json
                       \                                            /
                Number check: every number in the answer must appear in a tool result
                (one retry with the tool results; otherwise a visible warning)
                                       |
                 Answer + deterministic tables (comparison, drivers, savings)
```

| Layer | ESS: Supplier comparison | HSS: Pharmacy analytics |
|---|---|---|
| Data | 12 vendor quotations (4 PDF, 4 Excel, 4 CSV), rules file, vendor history | Pharmacy claims for 2025 and Jan-Nov 2026, enrolment, drug catalogue |
| Deterministic | Price, discount, procurement cost, 5-year TCO, rule checks | Expenditure, claim costs, utilization, cost per claim and per employee |
| Intelligence | Price outliers, hidden costs, history, SLA and warranty risks | Category, diabetes and specialty trends, cost-driver split, savings where the data allows |
| Agentic | Plans the evaluation, shortlists, explains rejections with evidence | Plans the investigation, drills down, chooses the next analysis |
| LLM | Explains the vendor recommendation | Explains the expenditure increase |
| Output | Best-fit vendor with evidence, for human approval | Cost drivers and savings opportunities, for review |

### Which part does what

| Deterministic (Python) | Intelligence (Python rules and analytics) | Agentic (LLM with tools) |
|---|---|---|
| Parse quotations into one schema | Flag prices more than 15% from the median | Work out which use case the request is about, and hand off |
| Unit price x quantity, discounts | Find hidden charges billed separately | Plan which tools a question needs |
| Extended support, maintenance x 5 years | Poor delivery history, defect rate | Call tools in order and read each result |
| Apply configured mandatory rules | Payment terms, SLA, replacement and warranty gaps | Recover when a step is missing (the tool says which one to run) |
| Yearly, quarterly and monthly spend; projection (LinearRegression) | Diabetes and specialty trends (aggregated, small groups hidden) | Reuse earlier results for follow-up questions |
| Exact cost-driver split | Savings only where the data supports an estimate | Write the explanation from tool results only |

The LLM never calculates a number, sets a vendor status, or invents a reason. Vendor status comes only from
`validate_vendor_requirements`. The recommendation rule is fixed in code: the lowest TCO among Eligible vendors,
with risk level as the tie-breaker.

## Tools (5 per agent)

| ESS tool | What it does |
|---|---|
| `extract_vendor_quotations` | Reads PDF (pypdf), Excel (openpyxl) and CSV quotations. Maps each vendor's own labels ("Lead Time", "Delivery") to one schema. Keeps the source line as evidence. Lists missing fields, hidden charges and vendors with no history |
| `validate_vendor_requirements(vendor)` | Applies every rule in `requirements.json`: Eligible, Requires Clarification or Rejected, with the quotation line for each failure |
| `calculate_total_cost_of_ownership` | Procurement cost and 5-year TCO for every vendor, ranked |
| `identify_vendor_risks` | Risk flags (they never reject): price outliers, hidden costs, history, payment terms, SLA, replacement policy, warranty gaps |
| `generate_final_recommendation` | Recommended vendor, savings, reasons with evidence, and why the others were rejected or need clarification |

| HSS tool | What it does |
|---|---|
| `get_pharmacy_claims` | Loads and checks the data. States what is not available (no diagnosis data) |
| `compare_yearly_expenditure` | Previous year, current year projected (scikit-learn), increase and %. Like-for-like KPIs: utilization rate, claims, cost per claim and per employee, brand vs generic, specialty, network, quarterly trend |
| `analyze_medication_categories(category)` | Year-over-year cost by category. Diabetes and specialty deep dives. Drill-down by drug and network |
| `identify_major_cost_drivers` | Splits the increase into enrolment, utilization, drug mix, network mix, price, plan design and rebates. The parts add up exactly to the total |
| `estimate_cost_savings` | Generic-alternative review, network pricing and rebate recovery, each with its basis and assumption. Lists the ideas that could not be estimated |

## 3 agentic use cases per workflow

A chatbot answers from memory. An agent **decides what to do**: it picks the tools, reads each result, and
chooses the next step. Each use case below shows a different kind of decision. Every one can be shown live.

### ESS: Supplier Evaluation Agent

**1. Full vendor evaluation: the agent plans a multi-step job**
- **Ask:** "Compare all vendor quotations for 10,000 laptops and recommend a supplier."
- **What the agent decides:** this needs the whole process, so it runs all 5 tools in order: read the quotes,
  check the rules, calculate the 5-year cost, look for risks, then recommend.
- **Result:** Vendor C is recommended (TCO INR 57.04 crore, saving INR 8.48 crore). 5 vendors are rejected, each
  with the line from its quote as proof. The final decision is left to the procurement committee.
- **Why it is agentic:** nobody tells it the steps. It plans them from the question.

**2. Questioning a single vendor: the agent investigates one case**
- **Ask:** "Vendor F is the cheapest. Why is it not recommended?"
- **What the agent decides:** it needs the rule results and the risk flags for Vendor F, then has to explain
  why the cheapest vendor loses.
- **Result:** Vendor F is cheapest, but it needs clarification: a 48-hour support response, 80% on-time
  delivery in the past, a price 31.4% below the median, and 100% payment in advance.
- **Why it is agentic:** it answers the question that was asked, using evidence instead of opinion.

**3. Narrow question in a new session: the agent recovers from a missing step**
- **Ask:** "Why was Vendor B rejected?" (as the first question)
- **What the agent decides:** it calls the rule check first. The tool replies that the quotations have not been
  read yet. The agent reads them and tries the rule check again. It uses 3 tool calls, not all 5, because it
  needs no costs or risks to answer this.
- **Result:** Rejected because the warranty is 1 year (3 required) and delivery is 45 days (30 required), each
  quoted from `vendor_b_quote.pdf`.
- **Why it is agentic:** it notices the problem, fixes the order itself, and does only the work needed.

### HSS: Pharmacy Benefit Analytics Agent

**1. "Why did costs double?": the agent plans an investigation**
- **Ask:** "Our pharmacy spend went from about $1 million to $2 million. Explain why."
- **What the agent decides:** a "why" question needs a full investigation. It loads the claims, measures the
  increase, looks at each medicine category, splits the increase into causes, then looks for savings.
- **Result:** $999,992 rising to a projected $2,094,067 (+109.4%). The drivers are drug mix 40.1%,
  utilization 23.9% and price 14.5%, plus smaller ones. They add up exactly to the total.
- **Why it is agentic:** it works like an analyst, moving from the big picture to the causes to the actions.

**2. Diabetes drill-down: the agent picks the right tool and setting**
- **Ask:** "Has diabetes-related spending increased?"
- **What the agent decides:** it needs one tool only, run with a setting: `analyze_medication_categories`
  with `category=diabetes`.
- **Result:** diabetes cost rose from $117,892 to $474,806 (+302.7%). The share of employees with a diabetes
  medication claim rose from 8.0% to 14.0%. Most of the rise is GLP-1 drugs. The answer says these figures come
  from medication claims, not diagnoses.
- **Why it is agentic:** it chooses the tool and fills in its setting from the question.

**3. "Where can we save money?": the agent recommends only what the data supports**
- **Ask:** "Where can we save money on pharmacy costs?"
- **What the agent decides:** it gathers the evidence first (the cost drivers), then asks the savings tool what
  can actually be measured.
- **Result:** about $113,296 a year from 5 opportunities: pharmacy network pricing, GLP-1 rebate recovery, a
  review of generic alternatives, and others. Each has its basis and assumption. Preventive programmes and
  specialty contracts are listed as not estimated, because the data cannot support a number. Medicine changes
  are left to clinicians.
- **Why it is agentic:** it recommends actions, but only with evidence, and it says what it does not know.

The brief's longer tool lists are covered inside these 10 tools. For example, `calculate_total_procurement_cost`,
`compare_vendor_pricing` and `evaluate_warranty_and_support` are all part of the TCO, risk and recommendation tools.

## Results on the synthetic data

**ESS (5-year TCO, INR crore)**

| Vendor | Unit price | TCO | Status | Why |
|---|---|---|---|---|
| **C** | 62,000 | **57.04** | **Recommended** | Lowest TCO of the 4 eligible vendors. Warranty 5 years, support and maintenance included, 4-hour SLA |
| F | 41,000 | 45.77 | Requires Clarification | 48-hour SLA, 80% on-time history, price 31.4% below the median, 100% advance payment |
| E | 58,000 | 65.52 | Eligible | Hidden installation charge: INR 3.50 crore |
| A | 60,000 | 66.50 | Eligible | Only 3-year warranty, so it pays for maintenance |
| L | 72,000 | 68.40 | Eligible | Price 20.5% above the median, new vendor |
| B | 56,000 | 68.88 | Rejected | Warranty 1 year (needs 3), delivery 45 days (needs 30) |
| D, I, J, K | | | Rejected | 8 GB RAM; 35-day delivery; 256 GB storage; only 6,000 units |
| G, H | | | Requires Clarification | SLA not stated; 72% on-time delivery |

The cheapest unit price (Vendor B, among A, B and C) has one of the highest TCOs. Vendor C has the highest unit
price of the three and the lowest TCO. It saves INR 8.48 crore against the next eligible vendor.

**HSS (net employer cost)**: $999,992 in 2025, projected $2,094,067 in 2026 (+109.4%). Like-for-like
(January to November), the cost rose by $973,039:

| Driver | Amount | Share |
|---|---|---|
| Drug mix shift (immunology biologic, GLP-1, oncology) | $390,607 | 40.1% |
| More claims per covered employee | $232,513 | 23.9% |
| Higher price for the same drug | $141,430 | 14.5% |
| More covered employees (800 to 880) | $90,778 | 9.3% |
| Plan design (2026 diabetes copay cap) | $62,173 | 6.4% |
| Pharmacy network mix (more specialty fills at Pharmacy Y) | $40,869 | 4.2% |
| Lower rebates per claim (GLP-1 rebate 20% to 14%) | $14,670 | 1.5% |

Diabetes-related cost rose from $117,892 to $474,806 (+302.7%). The share of employees with a diabetes medication
claim rose from 8.0% to 14.0%. The estimated savings are $113,296 a year. Preventive programmes and specialty
contracting are listed as not estimated, because the data cannot support a number.


## Safeguards

- **No invented numbers:** every number in an answer is checked against the tool results. If one is not
  found, the agent gets one retry; after that a visible warning is added.
- **Evidence for every rejection:** the quotation file and line, or the history file, or "not stated in the
  quotation".
- **Human approval:** ESS output is a draft for the procurement committee. The agent cannot place orders.
- **No clinical decisions:** requests to change, stop or dose medication are blocked. Generic options are framed
  as reviews with clinicians and the pharmacy benefit manager.
- **Privacy:** employee IDs are pseudonymised codes. Tools return aggregates only. Groups under 11 are
  suppressed. There is no diagnosis data, and condition trends are labelled as a medication-based proxy.

## Files

| File | Job |
|---|---|
| `main.py` | Three agents and handoffs, guardrails, number check, session memory, web page (8008) and terminal |
| `ess_tools.py` | ESS extraction, rules, TCO, risks, recommendation, comparison table |
| `hss_tools.py` | HSS expenditure, projection, categories, driver split, savings, report tables |
| `generate_data.py` | Synthetic quotations (PDF, Excel, CSV), rules, history, claims, enrolment |
| `test_tools.py` | Checks: TCO arithmetic, rejections, configurable rules, drivers adding up, suppression, guardrails |
| `data/ess/requirements.json` | Mandatory rules and risk thresholds: edit these, not the code |
| `data/hss/savings_assumptions.json` | Savings assumptions (conversion and steerage %), edit these, not the code |

## Limits

- All data is synthetic. The findings say nothing about real vendors or real employees.
- Quotation extraction maps known label variants. A real deployment would need more variants, or LLM-assisted
  extraction followed by validation and human review.
- The driver split is arithmetic (where the money went), not a causal analysis.
- Savings use stated planning assumptions (30% generic review conversion, 50% and 40% network steerage).
- The number check proves a number came from a tool, not that the sentence around it is right. Trust the tables
  first.
- The web page has no login and one shared session. Use it for local demos only.
