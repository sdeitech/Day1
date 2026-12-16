"""
Forecasting Agent. The LLM picks the tools; Python and scikit-learn make the predictions.

  python main.py        terminal, one main agent for both HSS and ESS
  python main.py hss    HSS only, http://127.0.0.1:8003
  python main.py ess    ESS only, http://127.0.0.1:8004
"""

import asyncio
import io
import json
import os
import re
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pandas as pd
from agents import (Agent, ModelSettings, OpenAIChatCompletionsModel, Runner, function_tool,
                    set_tracing_disabled)
from dotenv import load_dotenv
from openai import APIError, AsyncOpenAI

import ess_tools
import hss_tools
from generate_data import decrypt, ensure_data, patient_code

load_dotenv(Path(__file__).parent / ".env")
set_tracing_disabled(True)  # do not send traces to OpenAI
MODEL = os.environ.get("GROQ_MODEL", "openai/gpt-oss-120b")
PORTS = {"hss": 8003, "ess": 8004}


# ---------- Tools the LLM can call ----------
class Trace:
    """What happened while answering: tools called, and everything they returned."""
    steps, results = [], []


def run(tool, *args):
    """Run one tool, show it on screen, and return its result to the LLM."""
    label = f"{tool.__name__}({', '.join(args)})"
    try:
        result = json.dumps(tool(*args), default=int)
    except (KeyError, AttributeError):
        result = json.dumps({"error": "An earlier step is missing. Run the earlier workflow tools first."})
    except ValueError as error:
        result = json.dumps({"error": str(error)})
    Trace.steps.append(label)
    Trace.results.append(result)
    print(f"   [tool] {label}{'  -> ' + result if 'error' in result[:9] else ''}", flush=True)
    return result


@function_tool
def load_patient_readings() -> str:
    """HSS step 1: load and clean patient readings. Reports data gaps."""
    return run(hss_tools.load_patient_readings)


@function_tool
def calculate_patient_features() -> str:
    """HSS step 2: build 7-day history features. Needs step 1."""
    return run(hss_tools.calculate_patient_features)


@function_tool
def risk_baseline() -> str:
    """HSS step 3: baseline, tomorrow = same risk as today. Needs step 2."""
    return run(hss_tools.risk_baseline)


@function_tool
def predict_patient_risk(patient: str = "all") -> str:
    """HSS step 4: Logistic Regression risk for tomorrow. patient is 'all' or one code like PX12AB34. Needs step 2."""
    return run(hss_tools.predict_patient_risk, patient)


@function_tool
def evaluate_risk_predictions() -> str:
    """HSS step 5: baseline vs model: accuracy, precision, recall, F1. Needs steps 3 and 4."""
    return run(hss_tools.evaluate_risk_predictions)


@function_tool
def load_flower_sales() -> str:
    """ESS step 1: load and clean flower sales. Reports data gaps."""
    return run(ess_tools.load_flower_sales)


@function_tool
def calculate_sales_features() -> str:
    """ESS step 2: build past-sales features. Needs step 1."""
    return run(ess_tools.calculate_sales_features)


@function_tool
def demand_baseline(flower: str = "all") -> str:
    """ESS step 3: baseline, same day last week. flower is 'all' or one name. Needs step 2."""
    return run(ess_tools.demand_baseline, flower)


@function_tool
def predict_flower_demand(flower: str = "all") -> str:
    """ESS step 4: Linear Regression forecast for tomorrow and stock needed. Needs step 2."""
    return run(ess_tools.predict_flower_demand, flower)


@function_tool
def evaluate_demand_forecast(flower: str = "all") -> str:
    """ESS step 5: baseline vs model: MAE, WAPE, 7-day rolling test. Needs steps 3 and 4."""
    return run(ess_tools.evaluate_demand_forecast, flower)


TOOLS = {
    "hss": [load_patient_readings, calculate_patient_features, risk_baseline, predict_patient_risk,
            evaluate_risk_predictions],
    "ess": [load_flower_sales, calculate_sales_features, demand_baseline, predict_flower_demand,
            evaluate_demand_forecast],
}
for tool in TOOLS["hss"] + TOOLS["ess"]:
    if not tool.params_json_schema.get("properties"):  # Groq needs this form for tools without inputs
        tool.params_json_schema = {"type": "object", "properties": {}, "additionalProperties": False}
ABOUT = {"hss": "HSS: which patients may be at risk tomorrow (SpO2 < 92 or systolic BP >= 160).",
         "ess": "ESS: how many flowers will sell tomorrow, and the stock needed."}
RULES = """You are a Forecasting Agent. You coordinate tools; the tools make the predictions.
You cover only:
{about}
How to work:
- Decide which use case the request is about, then call that use case's tools one at a time.
- A new prediction needs all steps: load, features, baseline, predict, evaluate.
- If a tool returns an error, fix the cause (for example, run the missing step) and continue.
- For a follow-up, reuse numbers already in the conversation. Call a tool only if you need more.
- If the request is outside these use cases, say so and call no tools.
Answer rules:
- Use only numbers returned by tools. Never calculate, estimate or invent a number.
- Plain text, under 130 words, no tables or bold. Give the result, why, baseline vs model scores, and one data gap.
- HSS why: quote the tool's exact reasons for the top 2 patients, one by one. Never give ranges or group patients.
- If the baseline beats the model on a score, say so.
- HSS: say "flagged for clinical review". Never diagnose or suggest treatment. Write patient codes exactly.
- ESS: suggest stock for the manager to decide. You cannot place orders."""


# ---------- The agent ----------
class ForecastingAgent:
    def __init__(self, use_cases=("hss", "ess")):
        self.use_cases = use_cases
        self.history = []   # session memory: questions, answers and tool results
        self.verified = ""  # everything tools have returned in this session

    def build(self, client):
        return Agent(
            name="Forecasting Agent",
            instructions=RULES.format(about="\n".join(ABOUT[u] for u in self.use_cases)),
            tools=[t for u in self.use_cases for t in TOOLS[u]],
            model=OpenAIChatCompletionsModel(model=MODEL, openai_client=client),
            model_settings=ModelSettings(temperature=0, parallel_tool_calls=False,
                                         extra_body={"reasoning_effort": "low"}))

    def ask(self, question):
        Trace.steps, Trace.results = [], []
        if "hss" in self.use_cases and re.search(
                r"\b(medicines?|medications?|dos(e|es|age)|prescri\w*|treat(ment)?s?|diagnos\w*)\b", question, re.I):
            return {"answer": "I can't diagnose or recommend treatment. I can show which patients are flagged "
                              "for clinical review, and why.", "steps": [], "table": ""}
        safe = hide_ids(question)  # real patient IDs never reach the LLM
        messages = self.history[-8:] + [{"role": "user", "content": safe}]
        answer = asyncio.run(self.call(messages))
        self.verified += " ".join(Trace.results)
        unknown = unverified_numbers(answer, self.verified + safe)
        if unknown:  # ask once for a corrected answer
            answer = asyncio.run(self.call(messages + [
                {"role": "assistant", "content": answer},
                {"role": "user", "content": f"These numbers are not in the tool results: {unknown}. Rewrite the "
                                            f"answer without them. Tool results: {' '.join(Trace.results)}"}]))
            self.verified += " ".join(Trace.results)
            unknown = unverified_numbers(answer, self.verified + safe)
        if unknown:
            answer += f"\n[Warning: not confirmed by the tools: {', '.join(unknown)}]"
        # Keep the forecast and the scores, so follow-up questions have real numbers to use
        facts = "\n".join(r for s, r in zip(Trace.steps, Trace.results) if s.startswith(("predict", "evaluate")))
        self.history += [{"role": "user", "content": safe},
                         {"role": "assistant", "content": answer + (f"\n(Tool results: {facts})" if facts else "")}]
        return {"answer": show_ids(answer), "steps": list(Trace.steps), "table": self.table()}

    async def call(self, messages):
        for attempt in range(3):
            try:
                async with AsyncOpenAI(base_url="https://api.groq.com/openai/v1", max_retries=6,
                                       api_key=os.environ["GROQ_API_KEY"]) as client:
                    result = await Runner.run(self.build(client), messages, max_turns=15)
                # The model sometimes types special hyphens and spaces; make them normal
                return re.sub("[‐‑]", "-", re.sub("[  ]", " ", result.final_output)).replace("**", "")
            except APIError as error:
                # Groq sometimes rejects a badly written tool call; trying again fixes it
                if attempt == 2 or "tool" not in str(error).lower():
                    raise

    def table(self):
        tables = [show_ids(m.output_table().to_csv(index=False)) for m, step in
                  ((hss_tools, "predict_patient_risk(all)"), (ess_tools, "predict_flower_demand"))
                  if any(s.startswith(step) for s in Trace.steps) and any(s.startswith("evaluate") for s in Trace.steps)]
        # Real IDs go in first, then the columns are lined up
        return "\n\n".join(pd.read_csv(io.StringIO(t)).to_string(index=False) for t in tables)


def unverified_numbers(answer, source):
    """Numbers in the answer that no tool returned (and the user did not type)."""
    def numbers(text):
        text = re.sub(r"PX[0-9A-F]{6}", "", text)
        return re.findall(r"\d+(?:\.\d+)?", re.sub(r"(?<=\d),(?=\d{3})", "", text))

    known = {float(n) for n in numbers(source)} | {92, 160, 7, 14, 28}
    known |= {round(k * 100, 1) for k in known if k <= 1}  # 0.943 may be written as 94.3%
    return sorted({n for n in numbers(re.sub(r"(?m)^\s*\d+[.)]\s", "", answer))
                   if not any(abs(float(n) - k) <= 0.5 * 10 ** -len(n.partition(".")[2]) + 1e-9 for k in known)
                   and float(n) > 3})


# ---------- Patient IDs: real for the user, codes for the LLM ----------
def hide_ids(text):
    return re.sub(r"\bPT[\s-]?(\d{1,3})\b", lambda m: patient_code(f"PT-{int(m[1]):03d}"), text, flags=re.I)


def show_ids(text):
    readings = hss_tools.state.get("readings")
    if readings is None:
        return text
    rows = readings.drop_duplicates("patient_code")
    for code, encrypted in zip(rows.patient_code, rows.patient_id_encrypted):
        if code in text:
            text = text.replace(code, decrypt(encrypted))
    return text


# ---------- Terminal and web ----------
EXAMPLES = {"hss": ["Which patients are at risk tomorrow?", "Is PT-005 at risk tomorrow?", "How accurate is the model?"],
            "ess": ["Forecast tomorrow's rose demand", "How does that compare with last week?",
                    "Forecast all flowers for tomorrow"]}

PAGE = """<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>TITLE</title>
<style>body{font:16px system-ui;max-width:820px;margin:2rem auto;padding:0 1rem;color:#1c2733}
button{margin:0 .4rem .5rem 0;padding:.5rem .8rem;cursor:pointer}input{width:70%;padding:.6rem;font:inherit}
.q{font-weight:600;margin-top:1.5rem}.s{color:#54708c;font:13px monospace;margin:.5rem 0}.a{white-space:pre-wrap}
pre{background:#f1f4f7;padding:.8rem;overflow:auto}</style>
<h1>TITLE</h1><p>ABOUT</p><div id=ex></div>
<form id=f><input id=i placeholder="Ask a question" aria-label=Question> <button id=b>Ask</button></form><div id=log></div>
<script>const $=i=>document.getElementById(i);
function add(tag,cls,text){const e=document.createElement(tag);e.className=cls;e.textContent=text;$('log').append(e);return e}
async function ask(q){if(!q||$('b').disabled)return;$('b').disabled=true;$('i').value='';add('div','q',q);
const w=add('div','s','Working: calling tools...');
try{const r=await(await fetch('/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},
body:JSON.stringify({question:q})})).json();
w.textContent=r.steps&&r.steps.length?'Tools called: '+r.steps.join(' > '):'No tools called';
add('div','a',r.answer||r.error);if(r.table)add('pre','',r.table)}catch(e){w.textContent='Error: '+e}
$('b').disabled=false}
$('f').onsubmit=e=>{e.preventDefault();ask($('i').value.trim())};
EXAMPLES.forEach(x=>{const b=document.createElement('button');b.textContent=x;b.onclick=()=>ask(x);$('ex').append(b)})
</script>"""


def serve(use_case):
    agent, port = ForecastingAgent((use_case,)), PORTS[use_case]
    title = {"hss": "HSS Patient Risk Agent", "ess": "ESS Flower Demand Agent"}[use_case]
    page = (PAGE.replace("TITLE", title).replace("ABOUT", ABOUT[use_case].replace("<", "&lt;"))
            .replace("EXAMPLES", json.dumps(EXAMPLES[use_case])))

    class Handler(BaseHTTPRequestHandler):
        def reply(self, body, kind="application/json", status=200):
            self.send_response(status)
            self.send_header("Content-Type", kind + "; charset=utf-8")
            self.end_headers()
            self.wfile.write(body.encode())

        def do_GET(self):
            if self.path == "/":
                agent.history, agent.verified = [], ""  # opening the page starts a new session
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
        server = HTTPServer(("127.0.0.1", port), Handler)
    except OSError:
        sys.exit(f"Port {port} is already in use. Open http://127.0.0.1:{port} or stop the other copy.")
    print(f"{title}: http://127.0.0.1:{port}  (Ctrl+C to stop)", flush=True)
    server.serve_forever()


def terminal():
    agent = ForecastingAgent()
    print("Forecasting Agent (HSS patients + ESS flowers). Type 'exit' to stop.")
    print("Try: " + " | ".join([EXAMPLES["hss"][0], *EXAMPLES["ess"][:2]]))
    while (question := input("\nYou: ").strip()).lower() not in ("exit", "quit"):
        if not question:
            continue
        try:
            reply = agent.ask(question)
            print(f"\nAgent: {reply['answer']}" + (f"\n\n{reply['table']}" if reply["table"] else ""))
        except APIError as error:
            print(f"AI call failed: {error}")


if __name__ == "__main__":
    if not os.environ.get("GROQ_API_KEY"):
        sys.exit("GROQ_API_KEY is missing. Add GROQ_API_KEY=your-key to .env")
    ensure_data()
    try:
        mode = sys.argv[1].lower() if len(sys.argv) > 1 else "terminal"
        if mode in PORTS:
            serve(mode)
        elif mode == "terminal":
            terminal()
        else:
            sys.exit("Use: python main.py [hss|ess]")
    except (KeyboardInterrupt, EOFError):
        print("\nStopped.")
