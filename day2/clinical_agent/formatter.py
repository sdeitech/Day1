"""Render the clinical extraction JSON as a readable Markdown report."""

import json
from typing import Optional

from google.adk.agents.callback_context import CallbackContext
from google.genai import types

from .validator import validate_clinical_data

STATE_ICON = {"extracted": "✅", "inferred": "🟡", "missing": "❌"}
STATUS_ICON = {"valid": "🟢", "incomplete": "🟠", "invalid": "🔴"}


def _v(field) -> str:
    if not field or field.get("value") is None:
        return "—"
    value = field["value"]
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value)


def _row(label: str, field) -> str:
    field = field or {}
    state = field.get("state", "missing")
    source = (field.get("source") or {}).get("text") or ""
    note = field.get("inference_reason") or ""
    quote = f"“{source}”" if source else ""
    if note:
        quote = f"{quote} _(inferred: {note})_".strip()
    return f"| {label} | **{_v(field)}** | {STATE_ICON.get(state, '')} {state} | {quote} |"


def _table(rows) -> str:
    head = "| Field | Value | State | Source |\n|---|---|---|---|"
    return head + "\n" + "\n".join(rows)


def render_report(data: dict, check: dict) -> str:
    p = data.get("patient", {})
    status = check.get("validation_status", data.get("validation_status"))
    out = [
        "# 🩺 Clinical Extraction Report",
        f"**Status:** {STATUS_ICON.get(status, '')} `{status}` (checked by Python validator)",
        "",
        "## 👤 Patient",
        _table([
            _row("Name", p.get("patient_name")),
            _row("Patient ID", p.get("patient_id")),
            _row("Age", p.get("age")),
            _row("Sex", p.get("sex")),
        ]),
        "",
        "## 🤒 Presentation",
        _table([
            _row("Chief complaint", p.get("chief_complaint")),
            _row("Duration", p.get("duration")),
            _row("Diagnosis", p.get("diagnosis")),
            _row("Follow-up", p.get("follow_up_date")),
        ]),
        "",
        "## ❤️ Vitals",
    ]
    vitals = p.get("vitals", {})
    sys_, dia = vitals.get("bp_systolic"), vitals.get("bp_diastolic")
    if sys_ and dia and sys_.get("value") is not None and dia.get("value") is not None:
        out.append(f"**Blood pressure:** {_v(sys_)}/{_v(dia)} mmHg\n")
    out.append(_table([
        _row("BP systolic", sys_),
        _row("BP diastolic", dia),
    ]))

    out += ["", "## 📋 History"]
    history = p.get("history") or []
    out.append("\n".join(f"- {_v(h)}  _“{(h.get('source') or {}).get('text', '')}”_" for h in history) or "_None recorded_")

    out += ["", "## 💊 Medications"]
    meds = p.get("medications") or []
    if meds:
        out.append("| Action | Drug | Dose | Frequency | Duration |\n|---|---|---|---|---|")
        for m in meds:
            out.append(
                f"| {_v(m.get('action'))} | **{_v(m.get('name'))}** | {_v(m.get('dose'))} "
                f"| {_v(m.get('frequency'))} | {_v(m.get('duration'))} |"
            )
    else:
        out.append("_None prescribed_")

    out += ["", "## 🧪 Investigations"]
    inv = p.get("investigations") or []
    out.append("\n".join(f"- {_v(i)}" for i in inv) or "_None ordered_")

    missing = check.get("missing_required_fields") or []
    invalid = check.get("invalid_fields") or []
    questions = data.get("clarification_questions") or []
    out += ["", "## ⚠️ Validation"]
    out.append(f"- **Missing required:** {', '.join(missing) if missing else 'none'}")
    out.append(f"- **Invalid fields:** {', '.join(invalid) if invalid else 'none'}")
    if questions:
        out += ["", "### ❓ Clarification questions"]
        out += [f"{n}. {q}" for n, q in enumerate(questions, 1)]

    out += [
        "",
        "<details><summary>Raw JSON</summary>",
        "",
        "```json",
        json.dumps(data, indent=2, ensure_ascii=False),
        "```",
        "</details>",
    ]
    return "\n".join(out)


def render_after_agent(callback_context: CallbackContext) -> Optional[types.Content]:
    """After the agent runs: validate the JSON in Python, then show a readable report."""
    data = callback_context.state.get("clinical_extraction")
    if not data:
        return None
    if isinstance(data, str):
        try:
            data = json.loads(data)
        except json.JSONDecodeError:
            return None

    check = validate_clinical_data(data)
    data["validation_status"] = check.get("validation_status", data.get("validation_status"))
    callback_context.state["clinical_extraction"] = data
    callback_context.state["clinical_validation"] = {
        k: v for k, v in check.items() if k != "patient"
    }

    return types.Content(role="model", parts=[types.Part(text=render_report(data, check))])
