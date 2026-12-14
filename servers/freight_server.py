"""MCP server: commercial discussion -> freight quote request.

Same pattern as medical_server.py; only the fields and their rules are different.
NOTE: never print() in an MCP stdio server. stdout carries the protocol messages.
"""
import json

from mcp.server.mcpserver import MCPServer

from common import Store
from extraction import Field, FieldValue, describe, run, to_saved

FIELDS = [
    Field("customer_name", required=True, verbatim=True, 
          help="a person who asks for the quote, also from a speaker label ('Asha K.:', then status inferred); not garbled words"),
    Field("company", required=True, verbatim=True, help="the customer's company"),
    Field("contact_phone", "phone", required=True, verbatim=True),
    Field("contact_email", "email", verbatim=True),
    Field("origin_city", required=True, verbatim=True, help="pickup city"),
    Field("origin_pincode", "pincode", required=True, verbatim=True, help="never look it up from the city"),
    Field("destination_city", required=True, verbatim=True, help="delivery city"),
    Field("destination_pincode", "pincode", required=True, verbatim=True, help="never look it up from the city"),
    Field("commodity", required=True, help="the goods, e.g. 'auto parts'"),
    Field("package_type", help="e.g. pallets, cartons, drums"),
    Field("package_count", "integer", required=True, min=1, max=100_000),
    Field("weight_kg", "number", required=True, min=0.1, unit="kg", help="TOTAL weight in kg (1 ton = 1000 kg)"),
    Field("dimensions", help="size of one package or of the load, e.g. '4x4x5 ft'"),
    Field("hazardous", "yes_no", required=True, help="only if the text says so",
          words={"yes": ("hazardous", "hazmat", "dangerous goods", "flammable"),
                 "no": ("nonhazardous", "non hazardous", "not hazardous", "non hazmat", "not dangerous")}),
    Field("pickup_date", "date", required=True),
    Field("vehicle_type", help="e.g. '20 ft container', 'open truck'"),
    Field("insurance_required", "yes_no", help="only if insurance is mentioned",
          words={"yes": ("insurance required", "need insurance", "with insurance"),
                 "no": ("no insurance", "without insurance", "insurance not required", "don't need insurance")}),
]

mcp = MCPServer(
    name="Freight Quote",
    instructions=f"""For commercial discussions where someone wants goods transported or asks for a freight rate.
Never invent a rate. Placeholders and garbled words ('XYZ', 'ABC', 'source', 'destination') are not real
cities or companies: submit null and say why in `reason`.
Fields:
{describe(FIELDS)}""",
)
db = Store("freight", id_prefix="FRT")


def cross_check(found: dict[str, dict]) -> list[tuple[str, str]]:
    """Rules that involve two fields. Returns (field to set to null, why)."""
    origin, destination = found.get("origin_pincode"), found.get("destination_pincode")
    if origin and destination and origin["value"] == destination["value"]:
        message = "origin and destination pincode are the same"
        return [("origin_pincode", message), ("destination_pincode", message)]
    return []


@mcp.tool()
def extract(fields: list[FieldValue], source: dict, conversation_date: str) -> dict:
    """Submit the freight-quote fields found in a commercial discussion. Every value is checked against the text."""
    return run(FIELDS, fields, source, conversation_date, cross_check)


@mcp.tool()
def save_record(fields: list[FieldValue], source: dict, conversation_date: str) -> dict:
    """Check the fields again and save the record."""
    result = run(FIELDS, fields, source, conversation_date, cross_check)
    return {"id": db.add(to_saved(result, source, conversation_date))["id"]}


@mcp.resource("records://all", name="Saved quote requests", mime_type="application/json")
def all_records() -> str:
    return json.dumps(db.all(), ensure_ascii=False)


@mcp.resource("schema://fields", name="Field names", mime_type="application/json")
def field_names() -> str:
    return json.dumps([f.name for f in FIELDS])


if __name__ == "__main__":
    mcp.run()  # stdio transport
