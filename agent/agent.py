"""
The single agent used by BOTH applications (HSS + ESS).

Flow per question:
  user query (natural language)
    -> LLM (Groq) decides which tools to call
    -> tools enforce access + return facts with sources
    -> LLM writes a grounded summary with [source: ...] citations
    -> citation validator removes any source the tools never returned
"""

import json
import os
import re
from dataclasses import dataclass, field
from datetime import date

from groq import Groq, APIError, RateLimitError, AuthenticationError, BadRequestError

from . import access
from .tools import ToolBox, TOOL_SCHEMAS

DEFAULT_MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")
MAX_STEPS = 8
ORG = "Sunrise Multispeciality Hospital"   # fictional

APP_DESC = {
    "HSS": "HSS (Health app) - care team members ask about THEIR patients (vitals, labs, notes, trends).",
    "ESS": "ESS (Enterprise app) - staff search the organization-wide records archive within their role limits.",
}

SYSTEM_PROMPT = """You are the Records Assistant of {org}. You are ONE agent serving two applications:
- HSS (Health app): care team asks about their patients.
- ESS (Enterprise app): staff search the organization-wide records archive.

Current session
- Application: {app_desc}
- User: {user_name} | role: {role}
- Access rights: {access}
- Today's date: {today}

STRICT RULES
1. Use ONLY facts returned by tools in this conversation. Never use your own medical knowledge to state
   anything about a patient. Never invent values, dates, names, medicines or documents.
2. If requested information is not in the tool results, write "Not available" for that item
   (e.g. "Lipid panel: Not available in records"). Do not guess, estimate or fill gaps.
3. Cite every factual statement as [source: <path>] using the EXACT `source` value from the tool result.
   Only cite `source` values that a tool actually returned. If there is no source (e.g. "Not available"
   or access denied), write no citation at all - never invent a file name.
   Copy dates, numbers, doses and names EXACTLY as they appear in the tool result (dates as YYYY-MM-DD).
4. For trends (improving / declining / stable) use the `assessment` or `trend` fields computed by the
   tools. Do not calculate trends yourself.
5. If a tool returns NOT AUTHORIZED or ACCESS DENIED, tell the user they are not authorized for that
   information. Do not reveal or speculate whether the patient or record exists.
6. If the user gives a name, call find_patient first. If several patients match, ask which one.
7. For a patient summary, gather all relevant sources before writing: vitals, labs, medications AND the
   clinical documents (search_documents with the patient_id). For archive questions, use search_documents.
8. Answer format (Markdown, concise):
   **Summary** - 1-2 lines.
   Then only the relevant sections: **Vitals trend**, **Labs**, **Medications**, **Clinical notes**,
   **Not available / pending**.
   You summarise records; you do not give diagnoses or treatment advice.
9. Reply in the user's language (English or Hinglish).
"""

# Matches [source: x], 【source: x】 (gpt-oss style) and bare [folder/file.ext]; output normalised to [source: x]
CITE_RE = re.compile(r"[\[【]\s*(?:sources?:\s*)?([^\]】\n]*?/[^\]】\n]+)[\]】](?!\()", re.IGNORECASE)


@dataclass
class AgentResult:
    answer: str
    trace: list = field(default_factory=list)
    sources: list = field(default_factory=list)
    warnings: list = field(default_factory=list)


def validate_citations(answer: str, allowed: set):
    """Drop any cited source that no tool actually returned (hallucinated citation)."""
    warnings, cited = [], []

    def fix(m):
        parts = [s.strip() for s in re.split(r"[;,]", m.group(1)) if s.strip()]
        good = [s for s in parts if s in allowed]
        bad = [s for s in parts if s not in allowed]
        if bad:
            warnings.append(f"Removed unverified citation(s): {', '.join(bad)}")
        cited.extend(good)
        return f"[source: {', '.join(good)}]" if good else "[unverified - removed]"

    new = CITE_RE.sub(fix, answer)
    return new, sorted(set(cited)), warnings


class RecordsAgent:
    def __init__(self, store, api_key=None, model=None):
        self.store = store
        # max_retries: the SDK waits (honouring Groq's retry-after header) on free-tier 429s
        self.client = Groq(api_key=api_key or os.getenv("GROQ_API_KEY"), max_retries=5)
        self.model = model or DEFAULT_MODEL

    def _complete(self, messages):
        last_err = None
        for _ in range(2):  # one retry: Llama on Groq occasionally emits a malformed tool call
            try:
                return self.client.chat.completions.create(
                    model=self.model, messages=messages, tools=TOOL_SCHEMAS, tool_choice="auto",
                    temperature=0, max_tokens=1500)
            except BadRequestError as e:
                last_err = e
        raise last_err

    def ask(self, question: str, user: dict, app: str, history=None) -> AgentResult:
        try:
            access.check_app(user, app)
        except access.AccessDenied as e:
            return AgentResult(answer=f"ACCESS DENIED: {e}")

        tb = ToolBox(self.store, user, app)
        system = SYSTEM_PROMPT.format(org=ORG, app_desc=APP_DESC[app], user_name=user["name"], role=user["role"],
                                      access=access.describe_access(user), today=date.today().isoformat())
        messages = [{"role": "system", "content": system}]
        messages += (history or [])[-6:]
        messages.append({"role": "user", "content": question})

        try:
            answer = None
            for _ in range(MAX_STEPS):
                msg = self._complete(messages).choices[0].message
                if not msg.tool_calls:
                    answer = msg.content or ""
                    break
                messages.append({"role": "assistant", "content": msg.content, "tool_calls": [
                    {"id": tc.id, "type": "function",
                     "function": {"name": tc.function.name, "arguments": tc.function.arguments}}
                    for tc in msg.tool_calls]})
                for tc in msg.tool_calls:
                    try:
                        args = json.loads(tc.function.arguments or "{}") or {}
                    except json.JSONDecodeError:
                        args = {}
                    result = tb.call(tc.function.name, args)
                    messages.append({"role": "tool", "tool_call_id": tc.id,
                                     "content": json.dumps(result, separators=(",", ":"))})  # compact = fewer tokens
            if answer is None:
                answer = "I could not complete this request within the step limit. Please ask a more specific question."
        except AuthenticationError:
            return AgentResult(answer="Groq API key is invalid or missing. Set GROQ_API_KEY in the .env file.")
        except RateLimitError:
            return AgentResult(answer="Groq free-tier rate limit reached. Please wait a minute and try again.",
                               trace=tb.trace)
        except APIError as e:
            return AgentResult(answer=f"LLM error: {e}", trace=tb.trace)

        answer, cited, warnings = validate_citations(answer, tb.sources_seen)
        returned_data = any("error" not in t["result"] and "result" not in t["result"] for t in tb.trace)
        is_refusal = re.search(r"not available|not authori[sz]ed|access denied|which patient", answer, re.I)
        if returned_data and not cited and not is_refusal:
            warnings.append("The answer contains no source citations - verify it against the sources below.")
        if not tb.trace and re.search(r"\d", answer):
            warnings.append("No records were consulted for this answer - treat any facts in it as unverified.")
        return AgentResult(answer=answer, trace=tb.trace, sources=cited, warnings=warnings)
