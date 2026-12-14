"""MCP server: doctor-patient conversation -> patient record.

  - TOOL extract             the agent submits the values it found; the engine checks them
  - TOOL save_record         hidden from the LLM: only the app calls it, when the user presses Save
  - RESOURCE records://all   saved records, shown in the sidebar
  - RESOURCE schema://fields the valid field names

NOTE: never print() in an MCP stdio server. stdout carries the protocol messages.
"""
import json

from mcp.server.mcpserver import MCPServer

from common import Store
from extraction import Field, FieldValue, describe, find_all, run, to_saved

FIELDS = [
    Field("patient_name", required=True, verbatim=True, help="the patient, not the doctor"),
    Field("patient_id", required=True, verbatim=True, help="hospital / UHID / patient number"),
    Field("age", "number", required=True, max=120, unit="years", help="in years"),
    Field("sex", "choice", required=True,
          help="may be inferred from words like he/she, Mr/Mrs, beta/beti, leta/leti hoon; never from the name alone",
          words={"male": ("male", "man", "boy", "gentleman"), "female": ("female", "woman", "girl", "lady"),
                 "other": ("transgender", "non binary")}),
    Field("chief_complaint", required=True, help="the main problem, in the patient's words"),
    Field("duration", required=True, help="how long the chief complaint has lasted, e.g. '3 days'"),
    Field("vitals.bp_systolic", "integer", min=50, max=260, verbatim=True, help="upper BP number"),
    Field("vitals.bp_diastolic", "integer", min=30, max=160, verbatim=True, help="lower BP number"),
    Field("history[]", help="past illnesses, surgeries, allergies, family history that ARE present; "
                            "skip denied ones ('no diabetes')"),
    Field("medications[].name", required=True, verbatim=True, help="medicine name only, without the dose"),
    Field("medications[].dose", required=True, verbatim=True, help="e.g. '500 mg', '1 tablet'"),
    Field("medications[].frequency", required=True, help="e.g. 'twice a day'"),
    Field("medications[].action", "choice", help="what the DOCTOR decided; null if not clear",
          words={"start": ("start", "starting", "begin"), "continue": ("continue", "continuing", "keep taking"),
                 "stop": ("stop", "stopping", "discontinue")}),
    Field("investigations[]", help="tests the doctor orders, e.g. 'CBC'"),
    Field("diagnosis", verbatim=True, help="only if the DOCTOR says it; never work it out from symptoms"),
    Field("follow_up_date", "date", help="next visit"),
]

mcp = MCPServer(
    name="Medical Record",
    instructions=f"""For conversations between a doctor and a patient, or a doctor's dictated notes.
Never add a diagnosis, medicine or dose that was not said.
Fields:
{describe(FIELDS)}""",
)
db = Store("medical", id_prefix="MED")


def cross_check(found: dict[str, dict]) -> list[tuple[str, str]]:
    """Rules that involve two fields. Returns (field to set to null, why)."""
    problems = []
    high, low = found.get("vitals.bp_systolic"), found.get("vitals.bp_diastolic")
    if high and low and high["value"] <= low["value"]:  # we can't know which one is wrong, so drop both
        message = f"systolic ({high['value']}) must be higher than diastolic ({low['value']})"
        problems += [("vitals.bp_systolic", message), ("vitals.bp_diastolic", message)]
    sex, name = found.get("sex"), found.get("patient_name")
    if sex and name and find_all(sex["quote"], name["quote"]):
        problems.append(("sex", "a name does not tell someone's sex; quote other words (he/she, Mrs, beti) or submit null"))
    return problems


@mcp.tool()
def extract(fields: list[FieldValue], source: dict, conversation_date: str) -> dict:
    """Submit the patient-record fields found in a doctor-patient conversation. Every value is checked against the text."""
    return run(FIELDS, fields, source, conversation_date, cross_check)


@mcp.tool()
def save_record(fields: list[FieldValue], source: dict, conversation_date: str) -> dict:
    """Check the fields again and save the record."""
    result = run(FIELDS, fields, source, conversation_date, cross_check)
    return {"id": db.add(to_saved(result, source, conversation_date))["id"]}


@mcp.resource("records://all", name="Saved patient records", mime_type="application/json")
def all_records() -> str:
    return json.dumps(db.all(), ensure_ascii=False)


@mcp.resource("schema://fields", name="Field names", mime_type="application/json")
def field_names() -> str:
    return json.dumps([f.name for f in FIELDS])


if __name__ == "__main__":
    mcp.run()  # stdio transport
