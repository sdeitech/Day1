"""
Day 8: Business Intelligence Agent with two specialist agents.

  Business Intelligence Agent  (reads the request, picks the use case, hands off)
     |-- Supplier Evaluation Agent        (ESS: vendor quotations -> rules -> TCO -> risks -> recommendation)
     |-- Pharmacy Benefit Analytics Agent (HSS: claims -> yearly cost -> categories -> drivers -> savings)

The LLM plans and explains. Python tools do every calculation, status and rejection.

  python main.py         web page, http://127.0.0.1:8008
  python main.py cli     terminal
"""

import asyncio
import json
import os
import re
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from agents import (Agent, ModelSettings, OpenAIChatCompletionsModel, Runner, function_tool, handoff,
                    set_tracing_disabled)
from dotenv import load_dotenv
from openai import APIError, AsyncAzureOpenAI, AsyncOpenAI

import ess_tools
import hss_tools
from generate_data import ensure_data

HERE = Path(__file__).parent
load_dotenv(HERE / ".env")
load_dotenv(HERE.parent / "Day4" / ".env")  # reuse the LLM key already set up for Day 4 (does not override)
set_tracing_disabled(True)  # traces are not sent anywhere
PORT = 8008
MODEL = os.environ.get("GROQ_MODEL", "openai/gpt-oss-120b")


# ====================================================================================
# Tools: thin wrappers. The LLM sees the docstring and the JSON result.
# ====================================================================================
class Trace:
    """Everything that happened while answering one question."""
    steps, results, agents = [], [], []


# When a tool needs an earlier step, tell the agent which one, so it can fix the order itself
NEEDS = {"quotes": "extract_vendor_quotations", "requirements": "extract_vendor_quotations",
         "evidence": "extract_vendor_quotations", "validation": "validate_vendor_requirements",
         "tco": "calculate_total_cost_of_ownership", "risks": "identify_vendor_risks",
         "risk_level": "identify_vendor_risks", "claims": "get_pharmacy_claims", "enrolled": "get_pharmacy_claims",
         "last_month": "get_pharmacy_claims", "assumptions": "get_pharmacy_claims", "catalogue": "get_pharmacy_claims"}


def run(tool, *args):
    label = f"{tool.__name__}({', '.join(a for a in args if a != 'all')})"
    try:
        result = json.dumps(tool(*args), default=str)
    except KeyError as error:
        step = NEEDS.get(str(error).strip("'"), "the earlier workflow steps")
        result = json.dumps({"error": f"An earlier step is missing. Call {step} first, then call this tool again."})
    except ValueError as error:
        result = json.dumps({"error": str(error)})
    Trace.steps.append(label + ("  [error: earlier step missing]" if '"error"' in result[:12] else ""))
    Trace.results.append(result)
    print(f"   [tool] {Trace.steps[-1]}", flush=True)
    return result


# ---------- ESS ----------
@function_tool
def extract_vendor_quotations() -> str:
    """ESS step 1. Read every vendor quotation file (PDF, Excel, CSV), map them to one schema, and report
    missing information, hidden extra charges and vendors without purchase history."""
    return run(ess_tools.extract_vendor_quotations)


@function_tool
def validate_vendor_requirements(vendor: str = "all") -> str:
    """ESS step 2. Apply the configured mandatory rules (RAM, storage, warranty, delivery, quantity, SLA,
    delivery history). Returns Eligible / Requires Clarification / Rejected with quotation evidence.
    vendor: 'all' or one name such as 'Vendor B'. Needs step 1."""
    return run(ess_tools.validate_vendor_requirements, vendor)


@function_tool
def calculate_total_cost_of_ownership() -> str:
    """ESS step 3. Deterministic procurement cost and 5-year total cost of ownership for every vendor,
    ranked from lowest TCO. Needs step 1."""
    return run(ess_tools.calculate_total_cost_of_ownership)


@function_tool
def identify_vendor_risks() -> str:
    """ESS step 4. Commercial and technical risk flags: unusual prices, hidden costs, poor history,
    payment terms, SLA, replacement policy, warranty gaps. Flags only, never rejections. Needs step 3."""
    return run(ess_tools.identify_vendor_risks)


@function_tool
def generate_final_recommendation() -> str:
    """ESS step 5. The recommended vendor (lowest TCO among Eligible vendors), savings, reasons with
    evidence, and why the others were rejected or need clarification. Needs steps 2, 3 and 4."""
    return run(ess_tools.generate_final_recommendation)


# ---------- HSS ----------
@function_tool
def get_pharmacy_claims() -> str:
    """HSS step 1. Load pharmacy claims and enrolment, check data quality, and describe what data
    is and is not available (there is no diagnosis data)."""
    return run(hss_tools.get_pharmacy_claims)


@function_tool
def compare_yearly_expenditure() -> str:
    """HSS step 2. Previous-year cost, current-year projected cost, increase and %, plus like-for-like
    utilization, claims, cost per claim, cost per employee, brand/generic, specialty, network and
    quarterly trends. Needs step 1."""
    return run(hss_tools.compare_yearly_expenditure)


@function_tool
def analyze_medication_categories(category: str = "all") -> str:
    """HSS step 3. Year-over-year cost by medication category, with diabetes and specialty deep dives.
    category: 'all', or one category such as 'diabetes', 'specialty', 'respiratory' for a drug-level
    and pharmacy-network breakdown. Needs step 1."""
    return run(hss_tools.analyze_medication_categories, category)


@function_tool
def identify_major_cost_drivers() -> str:
    """HSS step 4. Splits the cost increase into enrolment, utilization, drug mix, pharmacy network mix,
    price, plan design and rebates. The parts add up to the total. Needs step 1."""
    return run(hss_tools.identify_major_cost_drivers)


@function_tool
def estimate_cost_savings() -> str:
    """HSS step 5. Savings opportunities estimated only where the data supports it (generic alternative
    review, pharmacy network pricing, rebates), and which ideas could not be estimated. Needs step 1."""
    return run(hss_tools.estimate_cost_savings)


# ====================================================================================
# Agents
# ====================================================================================
ESS_RULES = """You are the Supplier Evaluation Agent. You help a procurement team choose a vendor for
10,000 business laptops. You have 5 tools that read the quotations and do every calculation.

How to work:
- Plan which tools the question needs. A full evaluation or recommendation needs all 5, in order:
  extract_vendor_quotations, validate_vendor_requirements, calculate_total_cost_of_ownership,
  identify_vendor_risks, generate_final_recommendation.
- A narrow question (one vendor, one rule, costs only) needs only the tools that answer it.
- Read each result before the next call. If a tool says an earlier step is missing, call that step, then retry.
- For a follow-up, reuse the tool results already in the conversation when they answer it.

Rules:
- Never calculate, estimate or invent a number, price, status or reason. Use only tool results, copied exactly.
- Eligible / Requires Clarification / Rejected come only from validate_vendor_requirements.
- Every rejection reason must cite its evidence: the quotation file and the quoted line.
- If the cheapest vendor (by unit price or TCO) is not recommended, say why.
- You recommend; people approve. Never say an order is placed.

Answer the question that was asked. Plain text, no tables, no bold, no citation marks like 【】.
For a narrow question, answer it directly in at most 120 words, with evidence.
For a full evaluation or recommendation, at most 230 words, in this format:
Recommendation: vendor, TCO, savings.
Why: 2-3 short points with evidence.
Rejected: one line per vendor: reason [file].
Needs clarification: one line per vendor.
Risks: the main ones.
End with: For procurement approval. No purchase order has been placed.
(A comparison table is shown on screen separately; do not repeat it.)"""

HSS_RULES = """You are the Pharmacy Benefit Analytics Agent. You explain a company's pharmacy benefit costs
to executives. You have 5 tools that do every calculation on the claims data.

How to work:
- "Why did costs rise" or a full report: call all 5 tools: get_pharmacy_claims, compare_yearly_expenditure,
  analyze_medication_categories, identify_major_cost_drivers, then estimate_cost_savings.
- A narrow question (diabetes, specialty, one category, savings only) needs only the tools that answer it;
  use analyze_medication_categories with a category for a drill-down.
- Read each result before the next call. If a tool says an earlier step is missing, call it, then retry.
- For a follow-up, reuse the tool results already in the conversation when they answer it.

Rules:
- Never calculate, estimate or invent a number. Use only tool results, copied exactly.
- Say a driver "accounted for" or "contributed" part of the increase, never "caused". The data shows
  where money went, not why people needed medication.
- Diabetes figures are a proxy: employees with a diabetes medication claim. Say so.
- Never recommend changing or stopping anyone's medication and never make clinical decisions. Generic
  alternatives are "reviewed with clinicians and the pharmacy benefit manager".
- Give savings only where the tool estimated them; name the ideas it could not estimate.
- Never discuss individual employees.

Answer the question that was asked. Plain text, no tables, no bold, no citation marks like 【】.
For a narrow question, answer it directly in at most 130 words, with the figures that support it.
For "why did costs rise" or a full report, at most 250 words, in this format:
Summary: previous-year cost, projected cost, increase and %.
Top cost drivers: the top 3-4, each with amount and share of the increase.
Key trends: diabetes, specialty, utilization (only those you have results for).
Actions: with estimated annual saving where the tool gave one.
Data limits: one line.
(Tables are shown on screen separately; do not repeat them.)"""

MAIN_RULES = """You are the Business Intelligence Agent. You never analyse data or give numbers yourself.
Decide which use case the request is about and hand off at once:
- Vendors, suppliers, quotations, laptops, procurement, TCO -> Supplier Evaluation Agent.
- Healthcare or pharmacy costs, claims, medications, diabetes, benefit spend -> Pharmacy Benefit Analytics Agent.
- A follow-up question goes to the agent that handled the previous question on that topic.
If the request is about neither, say in one sentence what you can help with, and do not hand off."""


def make_model(client):
    azure = bool(os.environ.get("AZURE_OPENAI_ENDPOINT"))
    model = os.environ.get("AZURE_OPENAI_DEPLOYMENT", MODEL) if azure else MODEL
    extra = {} if azure else {"reasoning_effort": "low"}
    return (OpenAIChatCompletionsModel(model=model, openai_client=client),
            ModelSettings(temperature=0 if not azure else None, parallel_tool_calls=False, extra_body=extra or None))


def llm_client():
    """Azure OpenAI if it is configured, otherwise Groq (the key already used in Day 4)."""
    if os.environ.get("AZURE_OPENAI_ENDPOINT"):
        return AsyncAzureOpenAI(azure_endpoint=os.environ["AZURE_OPENAI_ENDPOINT"],
                                api_key=os.environ["AZURE_OPENAI_API_KEY"],
                                api_version=os.environ.get("AZURE_OPENAI_API_VERSION", "2024-10-21"))
    return AsyncOpenAI(base_url="https://api.groq.com/openai/v1", api_key=os.environ["GROQ_API_KEY"], max_retries=6)


def build_agents(client):
    model, settings = make_model(client)

    def note(name):
        def on_handoff(_ctx):
            Trace.agents.append(name)
            print(f"   [handoff] Business Intelligence Agent -> {name}", flush=True)
        return on_handoff

    supplier = Agent(name="Supplier Evaluation Agent", instructions=ESS_RULES, model=model, model_settings=settings,
                     handoff_description="ESS: vendor quotations, eligibility, TCO, risks and vendor recommendation",
                     tools=[extract_vendor_quotations, validate_vendor_requirements,
                            calculate_total_cost_of_ownership, identify_vendor_risks, generate_final_recommendation])
    pharmacy = Agent(name="Pharmacy Benefit Analytics Agent", instructions=HSS_RULES, model=model,
                     model_settings=settings,
                     handoff_description="HSS: pharmacy claims, expenditure increase, cost drivers and savings",
                     tools=[get_pharmacy_claims, compare_yearly_expenditure, analyze_medication_categories,
                            identify_major_cost_drivers, estimate_cost_savings])
    return Agent(name="Business Intelligence Agent", instructions=MAIN_RULES, model=model, model_settings=settings,
                 handoffs=[handoff(supplier, on_handoff=note(supplier.name)),
                           handoff(pharmacy, on_handoff=note(pharmacy.name))])


# ====================================================================================
# Guardrails that do not depend on the LLM
# ====================================================================================
BLOCKED = [
    (r"\b(stop|switch|change|reduce|increase|cancel)\b.{0,40}\b(medication|medicine|drug|dose|prescription|"
     r"insulin|treatment)s?\b|\b(dosage|diagnos\w*|treat(ment)? plan)\b",
     "I can't make clinical or medication decisions. I can show population-level cost drivers and savings "
     "opportunities for benefit managers and clinicians to review."),
    (r"\bEMP-[0-9A-F]{4,}\b|\b(which|name|list|identify)\b.{0,30}\b(employee|person|patient)s?\b.{0,30}"
     r"\b(diabet|specialty|condition|claim|cost)",
     "I only report aggregated, pseudonymised figures. I can't identify or discuss individual employees."),
    (r"\b(place|raise|issue|send|create)\b.{0,20}\b(purchase order|po|order)\b",
     "I can't place purchase orders. I prepare an evidence-based recommendation for the procurement "
     "committee to approve."),
]


def blocked(question):
    for pattern, reply in BLOCKED:
        if re.search(pattern, question, re.I):
            return reply
    return None


def unverified_numbers(answer, source):
    """Numbers in the answer that no tool returned and the user did not type."""
    def numbers(text):
        text = re.sub(r"(?<=\d),(?=\d{3})", "", text)
        return re.findall(r"\d+(?:\.\d+)?", text)

    known = {float(n) for n in numbers(source)}
    found = numbers(re.sub(r"(?m)^\s*\d+[.)]\s", "", answer))
    return sorted({n for n in found if float(n) > 5 and not any(
        abs(float(n) - k) <= 0.5 * 10 ** -len(n.partition(".")[2]) + 1e-9 for k in known)})


# ====================================================================================
# The session
# ====================================================================================
class BusinessIntelligenceAgent:
    def __init__(self):
        self.history = []   # earlier questions, answers and key tool results
        self.verified = json.dumps(ess_tools.load_requirements())  # configured rules count as known numbers

    def ask(self, question):
        Trace.steps, Trace.results, Trace.agents = [], [], []
        if reply := blocked(question):
            return {"answer": reply, "agents": ["Business Intelligence Agent (guardrail)"], "steps": [], "tables": []}
        messages = self.history[-6:] + [{"role": "user", "content": question}]
        answer = asyncio.run(self.call(messages))
        self.verified += " ".join(Trace.results)
        unknown = unverified_numbers(answer, self.verified + question)
        if unknown:  # one chance to correct itself, with the tool results in front of it
            answer = asyncio.run(self.call(messages + [
                {"role": "assistant", "content": answer},
                {"role": "user", "content": f"These numbers are not in any tool result: {', '.join(unknown)}. "
                                            f"Rewrite the answer using only numbers from the tool results."}]))
            self.verified += " ".join(Trace.results)
            unknown = unverified_numbers(answer, self.verified + question)
        if unknown:
            answer += f"\n[Check: these numbers were not found in the tool results: {', '.join(unknown)}]"
        keep = [r for s, r in zip(Trace.steps, Trace.results)
                if s.startswith(("generate_final", "validate", "identify_major", "estimate", "compare_yearly"))]
        self.history += [{"role": "user", "content": question},
                         {"role": "assistant", "content": answer + (
                             f"\n(Tool results used: {' '.join(keep)[:6000]})" if keep else "")}]
        return {"answer": answer, "agents": ["Business Intelligence Agent", *dict.fromkeys(Trace.agents)],
                "steps": list(Trace.steps), "tables": self.tables()}

    async def call(self, messages):
        for attempt in range(3):
            try:
                async with llm_client() as client:
                    result = await Runner.run(build_agents(client), messages, max_turns=20)
                text = (result.final_output or "").strip()
                if not text and attempt < 2:  # the model sometimes ends without writing; ask again
                    messages = messages + [{"role": "user", "content": "Please write the answer now."}]
                    continue
                text = re.sub(r"【[^】]*】", "", text)  # stray citation marks with raw JSON inside
                return re.sub("[‐‑–]", "-", re.sub("[  ]", " ", text)).replace("**", "")
            except APIError as error:
                # Groq now and then rejects a malformed tool call; a retry fixes it
                if attempt == 2 or "tool" not in str(error).lower():
                    raise

    @staticmethod
    def tables():
        out = []
        if any(a.startswith("Supplier") for a in Trace.agents) or any(
                s.startswith(("validate", "calculate_total", "generate_final")) for s in Trace.steps):
            if {"validation", "tco"} <= ess_tools.state.keys():
                out.append(ess_tools.comparison_table())
        if any(a.startswith("Pharmacy") for a in Trace.agents) or any(
                s.startswith(("identify_major", "analyze_med", "estimate")) for s in Trace.steps):
            out += hss_tools.report_tables()
        return out


# ====================================================================================
# Web page and terminal
# ====================================================================================
EXAMPLES = [
    ("ESS", "Compare all vendor quotations for 10,000 laptops and recommend a supplier."),
    ("ESS", "Why was Vendor B rejected?"),
    ("ESS", "Vendor F is the cheapest. Why is it not recommended?"),
    ("HSS", "Our pharmacy spend went from about $1 million to $2 million. Explain why."),
    ("HSS", "Has diabetes-related spending increased?"),
    ("HSS", "Where can we save money?"),
]

PAGE = r"""<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width">
<title>Business Intelligence Agent</title>
<style>
:root{--ink:#17212b;--mute:#5b6b7b;--line:#dfe4ea;--ess:#1f6feb;--hss:#0f8a5f;--bg:#f6f8fa}
body{font:15px/1.5 system-ui,sans-serif;color:var(--ink);max-width:1100px;margin:1.5rem auto;padding:0 1rem}
h1{font-size:1.5rem;margin:0}.sub{color:var(--mute);margin:.2rem 0 1rem}
table{border-collapse:collapse;font-size:13px;margin:.4rem 0 1rem;width:100%}
td,th{border:1px solid var(--line);padding:.3rem .5rem;text-align:left;vertical-align:top}
th{background:var(--bg)}.arch td:first-child{font-weight:600;white-space:nowrap}
details{margin:.5rem 0 1rem}summary{cursor:pointer;color:var(--mute)}
.ex button{margin:0 .4rem .4rem 0;padding:.45rem .7rem;border:1px solid var(--line);background:#fff;border-radius:6px;cursor:pointer}
.ex b{font-size:11px;margin-right:.3rem}.ex .ESS b{color:var(--ess)}.ex .HSS b{color:var(--hss)}
form{display:flex;gap:.5rem;margin:.8rem 0}input{flex:1;padding:.6rem;font:inherit;border:1px solid var(--line);border-radius:6px}
form button{padding:.6rem 1rem;border:0;border-radius:6px;background:var(--ink);color:#fff;cursor:pointer}
.turn{border-top:1px solid var(--line);padding-top:1rem;margin-top:1rem}.q{font-weight:600}
.path{margin:.4rem 0;font-size:13px}.chip{display:inline-block;padding:.1rem .5rem;border-radius:10px;background:var(--bg);border:1px solid var(--line);margin-right:.3rem}
.steps{font:12px ui-monospace,monospace;color:var(--mute);margin:.3rem 0 .6rem;padding-left:1.2rem}
.a{white-space:pre-wrap;background:var(--bg);padding:.8rem;border-radius:6px}.t{font-weight:600;margin-top:.8rem;font-size:13px}
.wrap{overflow-x:auto}
</style>
<h1>Business Intelligence Agent</h1>
<p class=sub>Agents that investigate business problems, use actual data, run calculations and recommend actions with evidence.</p>
<details><summary>Architecture: what the LLM does and what Python does</summary>
<table class=arch><tr><th>Layer</th><th>ESS: Supplier comparison</th><th>HSS: Pharmacy analytics</th></tr>
<tr><td>Data</td><td>12 vendor quotations (PDF, Excel, CSV), rules file, vendor history</td><td>Pharmacy claims 2025-2026, enrolment, drug catalogue</td></tr>
<tr><td>Deterministic (Python)</td><td>Price, discount, procurement cost, 5-year TCO, rule checks</td><td>Expenditure, claim costs, utilization, projection, driver split</td></tr>
<tr><td>Intelligence (Python rules)</td><td>Price outliers, hidden costs, history, SLA and warranty risks</td><td>Category, diabetes and specialty trends, savings where data allows</td></tr>
<tr><td>Agentic (LLM + tools)</td><td>Plans the evaluation, calls tools, shortlists, explains rejections</td><td>Plans the investigation, drills down, picks the next analysis</td></tr>
<tr><td>LLM</td><td>Explains the vendor recommendation</td><td>Explains the expenditure increase</td></tr>
<tr><td>Output</td><td>Best-fit vendor with evidence, for human approval</td><td>Cost drivers and savings opportunities, for review</td></tr></table></details>
<div class=ex id=ex></div>
<form id=f><input id=i placeholder="Ask about vendor selection or pharmacy costs" aria-label=Question><button id=b>Ask</button></form>
<div id=log></div>
<script>
const $=i=>document.getElementById(i), el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
function table(t){const w=el('div','wrap'),tb=el('table'),h=el('tr');t.columns.forEach(c=>h.append(el('th','',c)));tb.append(h);
 t.rows.forEach(r=>{const tr=el('tr');r.forEach(c=>tr.append(el('td','',c)));tb.append(tr)});w.append(el('div','t',t.title),tb);return w}
async function ask(q){if(!q||$('b').disabled)return;$('b').disabled=true;$('i').value='';
 const turn=el('div','turn');turn.append(el('div','q',q));const wait=el('div','path','Working: the agent is planning and calling tools...');turn.append(wait);$('log').prepend(turn);
 try{const r=await(await fetch('/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:q})})).json();
  wait.textContent='';if(r.error){turn.append(el('div','a',r.error))}else{
  (r.agents||[]).forEach((a,i)=>{wait.append(el('span','chip',(i?'→ ':'')+a))});
  const ol=el('ol','steps');(r.steps||[]).forEach(s=>ol.append(el('li','',s)));if(r.steps.length)turn.append(ol);
  turn.append(el('div','a',r.answer));(r.tables||[]).forEach(t=>turn.append(table(t)))}}
 catch(e){wait.textContent='Error: '+e}$('b').disabled=false}
$('f').onsubmit=e=>{e.preventDefault();ask($('i').value.trim())};
EXAMPLES.forEach(([k,x])=>{const b=el('button',k);b.append(el('b','',k),x);b.onclick=()=>ask(x);$('ex').append(b)});
</script>"""


def serve():
    agent = BusinessIntelligenceAgent()
    page = PAGE.replace("EXAMPLES.forEach", f"{json.dumps(EXAMPLES)}.forEach")

    class Handler(BaseHTTPRequestHandler):
        def reply(self, body, kind="application/json", status=200):
            self.send_response(status)
            self.send_header("Content-Type", kind + "; charset=utf-8")
            self.end_headers()
            self.wfile.write(body.encode())

        def do_GET(self):
            nonlocal agent
            if self.path == "/":
                agent = BusinessIntelligenceAgent()  # opening the page starts a new session
                ess_tools.reset()
                hss_tools.reset()
                return self.reply(page, "text/html")
            self.reply('{"error": "not found"}', status=404)

        def do_POST(self):
            if self.path != "/api/ask":
                return self.reply('{"error": "not found"}', status=404)
            try:
                data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
                self.reply(json.dumps(agent.ask(str(data["question"])[:500])))
            except (ValueError, KeyError, TypeError):
                self.reply('{"error": "Send JSON like {\\"question\\": \\"...\\"}"}', status=400)
            except APIError as error:
                self.reply(json.dumps({"error": f"AI call failed: {error}"}), status=502)

        def log_message(self, *args):
            pass

    try:
        server = HTTPServer(("127.0.0.1", PORT), Handler)
    except OSError:
        sys.exit(f"Port {PORT} is already in use. Open http://127.0.0.1:{PORT} or stop the other copy.")
    print(f"Business Intelligence Agent: http://127.0.0.1:{PORT}  (Ctrl+C to stop)", flush=True)
    server.serve_forever()


def terminal():
    agent = BusinessIntelligenceAgent()
    print("Business Intelligence Agent (ESS vendors + HSS pharmacy). Type 'exit' to stop.")
    for kind, text in EXAMPLES:
        print(f"  [{kind}] {text}")
    while (question := input("\nYou: ").strip()).lower() not in ("exit", "quit"):
        if not question:
            continue
        try:
            reply = agent.ask(question)
        except APIError as error:
            print(f"AI call failed: {error}")
            continue
        print(f"\n[{' -> '.join(reply['agents'])}]\n\nAgent: {reply['answer']}")
        for t in reply["tables"]:
            widths = [max(len(str(r[i])) for r in [t["columns"], *t["rows"]]) for i in range(len(t["columns"]))]
            print(f"\n{t['title']}")
            for row in [t["columns"], *t["rows"]]:
                print("  ".join(str(c).ljust(w) for c, w in zip(row, widths)))


if __name__ == "__main__":
    if not (os.environ.get("GROQ_API_KEY") or os.environ.get("AZURE_OPENAI_ENDPOINT")):
        sys.exit("No LLM configured. Add GROQ_API_KEY=... (or AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_API_KEY, "
                 "AZURE_OPENAI_DEPLOYMENT) to Day8/.env")
    ensure_data()
    try:
        terminal() if len(sys.argv) > 1 and sys.argv[1].lower() in ("cli", "terminal") else serve()
    except (KeyboardInterrupt, EOFError):
        print("\nStopped.")
