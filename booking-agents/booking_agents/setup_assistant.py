"""AI setup assistant: turns a plain-language business description into a config file.

The owner says what the business is ("a 3-chair barber shop open 10 to 9, closed
Monday, haircut 200, beard 100") and the model fills in an appointments or
orders config, which is validated by the same code that runs the agents.
"""
from __future__ import annotations

import json

from .registry import list_templates, validate_config

SYSTEM = """You set up an AI booking agent for a small business. Turn the owner's description into ONE JSON config and submit it with the submit_config tool.

Pick the engine:
- "appointments" when customers book a time (clinic, salon, spa, restaurant table, tutor, consultant, gym, car service, photographer...).
- "orders" when customers order items from a list (florist, bakery, food delivery or takeaway, sweets, grocery, gifts, catering...).

Rules:
- Follow the field names and shapes in the example configs below exactly. Keep "type", "key", "name", "business_kind", "timezone" (default "Asia/Kolkata"), "address", "phone".
- "key": short lowercase id with dashes, made from the business name (e.g. "glow-salon").
- Appointments: every resource needs id, name, slot_minutes, capacity and a weekly schedule using mon..sun with ["HH:MM","HH:MM"] 24-hour ranges. Use "labels" to name things the way this business does (doctor/patient, stylist/client, table area/guest, tutor/student). Set "medical": true and an "emergency_note" only for healthcare. Set "ask_party_size": true for restaurants and group bookings.
- Orders: products need id, name, numeric price. Set "fulfilment" to the options offered, "delivery_areas" with fees if they deliver, "time_slots" like "10:00-13:00", "payment_methods", and "min_lead_hours".
- Use only facts the owner gave. Where something is missing, use the example's sensible default and put realistic placeholders like "+91 00000 00000" for unknown contact details. Put special policies in "extra_instructions".
- Do not include the "template" field.
If submit_config returns an error, fix the config and submit again. After a successful submit, reply with one short sentence."""


class SetupAssistant:
    def __init__(self, provider):
        self.provider = provider

    def draft(self, description: str, template_id: str | None = None, base: dict | None = None) -> dict:
        templates = {t["id"]: t for t in list_templates()}
        examples = [templates[i]["config"] for i in ("clinic", "florist") if i in templates]
        if template_id in templates:
            examples.insert(0, templates[template_id]["config"])
        system = SYSTEM + "\n\nExample configs:\n" + "\n\n".join(json.dumps(e, ensure_ascii=False) for e in examples)
        if base:
            user = ("Here is the current config:\n" + json.dumps(base, ensure_ascii=False)
                    + "\n\nApply this change and submit the full updated config:\n" + description)
        else:
            user = "Business description from the owner:\n" + description
        result: dict = {}

        def run_tool(name: str, args: dict) -> tuple[str, bool]:
            if name != "submit_config":
                return f"Error: unknown tool {name}", True
            try:
                cfg = json.loads(args["config_json"])
                cfg.pop("template", None)
                validate_config(cfg)
            except (ValueError, KeyError, TypeError) as e:
                return f"Error: {e}", True
            except Exception as e:  # build errors from bad shapes
                return f"Error: config could not be built: {e}", True
            result["config"] = cfg
            return json.dumps({"ok": True}), False

        tools = [{"name": "submit_config", "description": "Submit the complete business config as a JSON string.",
                  "input_schema": {"type": "object", "properties": {"config_json": {"type": "string"}},
                                   "required": ["config_json"], "additionalProperties": False}}]
        history: list = []
        reply = self.provider.turn(history, system, tools, user, "This is the business owner setting up their agent.", run_tool)
        if "config" not in result:
            raise ValueError(reply or "The assistant could not build a valid config. Try adding more detail.")
        return {"config": result["config"], "message": reply or "Done."}
