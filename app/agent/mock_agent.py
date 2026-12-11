"""Offline rule-based agent: routing, entity extraction and multi-turn slot filling without an LLM.

It works from the same registry as the LLM agent, so businesses registered at runtime are
supported too (through the generic, config-driven handler that uses each parameter's `prompt`).
"""
from __future__ import annotations

import re
import threading
from dataclasses import dataclass, field
from datetime import date
from typing import Callable

from app.agent.extract import (
    Entities, bare_time, extract_entities, first_number, freeform_name, stem, stems, tokenize,
)
from app.services.dispatcher import ToolDispatcher
from app.services.registry import BusinessRegistry

_ABORT_RE = re.compile(r"^\s*(never\s*mind|nevermind|forget it|stop|abort|start over|cancel that|no thanks)\b",
                       re.I)
_COMMAND_RE = re.compile(
    r"^\s*(?:please\s+|can you\s+|could you\s+|i(?:'d| would) like to\s+|i want to\s+|i need to\s+)?"
    r"(show|list|browse|cancel|reschedule|book|order|what|which|who|track|change|update|find|look|check|"
    r"where|place|reserve|send|buy|get|see|i want|i'd like|i would like|i need)\b", re.I)
_GREETING_RE = re.compile(r"^\s*(hi|hello|hey|good (morning|afternoon|evening)|help|what can you do)\b", re.I)

_SPECIALTY_SYNONYMS = {"skin": "dermatology", "rash": "dermatology", "acne": "dermatology",
                       "physio": "physiotherapy", "sports": "physiotherapy",
                       "diet": "nutrition", "dietitian": "nutrition", "nutritionist": "nutrition",
                       "gp": "general", "checkup": "general"}


@dataclass
class Draft:
    business_id: str
    tool_name: str
    slots: dict = field(default_factory=dict)
    pending: str | None = None
    any_of: list[str] = field(default_factory=list)


@dataclass
class Reply:
    reply: str
    domain: str = "general"
    tool_calls: list[dict] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {"reply": self.reply, "domain": self.domain, "tool_calls": self.tool_calls}


class MockAgent:
    def __init__(self, registry: BusinessRegistry, dispatcher: ToolDispatcher,
                 today: Callable[[], date] = date.today):
        self.registry = registry
        self.dispatcher = dispatcher
        self.today = today
        self._drafts: dict[str, Draft] = {}
        self._lock = threading.RLock()

    # ------------------------------------------------------------------ public
    def reset(self, session_id: str) -> None:
        with self._lock:
            self._drafts.pop(session_id, None)

    def has_draft(self, session_id: str) -> bool:
        return session_id in self._drafts

    def respond(self, session_id: str, message: str) -> dict:
        with self._lock:
            return self._respond(session_id, (message or "").strip()).as_dict()

    # ------------------------------------------------------------- top level
    def _respond(self, sid: str, text: str) -> Reply:
        if not text:
            return Reply(self._help())
        catalog = self._catalog_cache = self._load_catalog()
        providers = self._providers_cache = self._load_providers()
        vocabulary = {t for row in catalog + providers for t in tokenize(f"{row['name']} {row.get('category', '')} "
                                                                          f"{row.get('specialty', '')}")}
        ent = extract_entities(text, self.today(), list(self.registry.ref_prefixes()), vocabulary)

        draft = self._drafts.get(sid)
        if draft and not self.registry.find_tool(draft.tool_name):
            self._drafts.pop(sid, None)
            draft = None
        if draft:
            if _ABORT_RE.match(text):
                self._drafts.pop(sid, None)
                return Reply("No problem, I've dropped that request. What else can I help you with?",
                             draft.business_id)
            if not self._is_new_request(text, ent, draft):
                return self._continue(sid, draft, text, ent)
            self._drafts.pop(sid, None)

        biz = self._route(text, ent)
        if biz is None:
            if _GREETING_RE.match(text):
                return Reply(self._help())
            return Reply("I'm not sure which service you need yet.\n\n" + self._help())

        plan = self._plan(biz, text, ent)
        if isinstance(plan, Reply):
            return plan
        tool_name, any_of = plan
        _, tool = self.registry.find_tool(tool_name)
        draft = Draft(biz["id"], tool_name, self._fill_slots(biz, tool, text, ent), any_of=any_of)
        return self._advance(sid, draft)

    def _is_new_request(self, text: str, ent: Entities, draft: Draft) -> bool:
        prefixes = self.registry.ref_prefixes()
        biz = self.registry.get(draft.business_id)
        if ent.refs and (draft.pending is None or self._kind(draft, draft.pending) != "ref"):
            if any(prefixes.get(r.split("-")[0]) != draft.business_id for r in ent.refs):
                return True
        if not _COMMAND_RE.match(text):
            return False
        other = self._route(text, ent)
        if other is None:
            return False
        if other["id"] != draft.business_id:
            return True
        plan = self._plan(biz, text, ent)
        return not isinstance(plan, Reply) and plan[0] != draft.tool_name

    # --------------------------------------------------------------- routing
    def _route(self, text: str, ent: Entities) -> dict | None:
        prefixes = self.registry.ref_prefixes()
        for ref in ent.refs:
            biz = self.registry.get(prefixes.get(ref.split("-")[0], ""))
            if biz:
                return biz
        msg = stems(text)
        lowered = text.lower()
        best, best_score = None, 0
        for biz in self.registry.list():
            score = 0
            for kw in biz["keywords"]:
                if " " in kw or "-" in kw:
                    score += kw in lowered
                else:
                    score += stem(kw) in msg
            if score > best_score:
                best, best_score = biz, score
        if best:
            return self.registry.get(best["id"])
        if self._match_provider(text) or self._match_specialty(text):
            return self.registry.by_local_service("appointments")
        if self._match_item(text):
            return self.registry.by_local_service("orders")
        return None

    def _plan(self, biz: dict, text: str, ent: Entities):
        """Return (tool_name, any_of) or a Reply when the intent is unclear."""
        service = biz.get("local_service") if biz["adapter"] == "local" else None
        action, any_of = None, []
        if service == "appointments":
            action, any_of = self._appointment_intent(text, ent)
        elif service == "orders":
            action, any_of = self._order_intent(text, ent)
        if action:
            tool = next((t for t in biz["tools"] if t.get("action") == action), None)
            if tool:
                return tool["name"], any_of
        return self._generic_intent(biz, text, ent)

    def _appointment_intent(self, text: str, ent: Entities):
        t = text.lower()
        if re.search(r"\bcancel", t):
            return "cancel_appointment", []
        if re.search(r"\b(reschedul\w*|postpone|move (?:my|the|it)|change (?:my|the) (?:appointment|booking|time|date)"
                     r"|push (?:it|my|the))", t):
            return "reschedule_appointment", []
        if ent.refs or re.search(r"\b(my (?:appointment|booking)s?|look ?up|check (?:on )?my|status|find my|upcoming)\b", t):
            return "list_appointments", ["booking_ref", "patient_name"]
        if re.search(r"\b(book|schedule|make an?|set up|reserve|appointment)\b", t) or ent.date or ent.time:
            return "book_appointment", []
        return "list_providers", []

    def _order_intent(self, text: str, ent: Entities):
        t = text.lower()
        if re.search(r"\bcancel", t):
            return "cancel_order", []
        if re.search(r"\b(change|update|modify|edit|move|reschedul\w*|postpone|new address|different address)\b", t) \
                and (ent.refs or re.search(r"\b(order|delivery)\b", t)):
            return "update_order", ["delivery_date", "delivery_address", "gift_message"]
        if ent.refs or re.search(r"\b(my orders?|track|status|where is|look ?up|check (?:on )?my)\b", t):
            return "list_orders", ["order_ref", "customer_name"]
        ordering = re.search(r"\b(order|buy|purchase|send|deliver|get me|i(?:'d| would) like|i want)\b", t)
        browsing = re.search(r"\b(catalog(?:ue)?|browse|menu|what (?:flowers|do you have|are)|options|prices?|list|"
                             r"show|search|available|in stock|have)\b", t)
        if browsing and not ordering:
            return "list_catalog", []
        if ordering or (self._match_item(text) and (ent.quantity or ent.address or ent.date)):
            return "place_order", []
        return "list_catalog", []

    def _generic_intent(self, biz: dict, text: str, ent: Entities):
        msg = stems(text)
        best, best_score = None, 0
        for tool in biz["tools"]:
            name_terms = {stem(w) for w in tool["name"].lower().split("_") if len(w) > 1}
            desc_terms = stems(tool["description"])
            score = 2 * len(msg & name_terms) + len(msg & desc_terms)
            if ent.refs and any(self._param_kind(tool, p) == "ref" for p in tool["parameters"]):
                score += 3
            if score > best_score:
                best, best_score = tool, score
        if best is None and len(biz["tools"]) == 1:
            best = biz["tools"][0]
        if best is None:
            options = "\n".join(f"• {t['description']}" for t in biz["tools"])
            return Reply(f"Here's what I can do for {biz['name']}:\n{options}\n\nWhat would you like to do?", biz["id"])
        return best["name"], []

    # ------------------------------------------------------------ slot filling
    @staticmethod
    def _param_kind(tool: dict, pname: str) -> str:
        spec = tool["parameters"].get(pname, {})
        n = pname.lower()
        if n in {"ref", "reference", "booking_ref", "order_ref"} or n.endswith("_ref") or n.endswith("_id"):
            return "ref"
        if "date" in n:
            return "date"
        if "time" in n:
            return "time"
        if n in {"doctor_name", "provider_name", "doctor", "provider"}:
            return "provider"
        if n == "specialty":
            return "specialty"
        if n in {"item_name", "item", "product", "product_name"}:
            return "item"
        if n == "query":
            return "query"
        if "phone" in n:
            return "phone"
        if "address" in n:
            return "address"
        if "gift" in n or "message" in n or n == "note":
            return "gift"
        if n == "reason":
            return "reason"
        if n.endswith("name"):
            return "name"
        return {"integer": "int", "number": "number", "boolean": "bool"}.get(spec.get("type"), "text")

    def _kind(self, draft: Draft, pname: str) -> str:
        found = self.registry.find_tool(draft.tool_name)
        return self._param_kind(found[1], pname) if found else "text"

    def _ref_for(self, biz: dict, ent: Entities) -> str | None:
        if biz.get("ref_prefix"):
            match = next((r for r in ent.refs if r.startswith(biz["ref_prefix"] + "-")), None)
            if match:
                return match
        return ent.refs[0] if ent.refs else None

    def _fill_slots(self, biz: dict, tool: dict, text: str, ent: Entities, skip: set | None = None) -> dict:
        """Fill parameters from entities that were explicitly recognised in the message."""
        skip = skip or set()
        slots = {}
        for pname in tool["parameters"]:
            if pname in skip:
                continue
            kind = self._param_kind(tool, pname)
            value = {
                "ref": lambda: self._ref_for(biz, ent),
                "date": lambda: ent.date,
                "time": lambda: ent.time,
                "phone": lambda: ent.phone,
                "address": lambda: ent.address,
                "gift": lambda: ent.gift_message,
                "reason": lambda: ent.reason,
                "name": lambda: ent.name,
                "int": lambda: ent.quantity,
                "provider": lambda: self._match_provider(text),
                "specialty": lambda: self._match_specialty(text),
                "item": lambda: self._match_item(text),
                "query": lambda: self._match_item(text),
            }.get(kind, lambda: None)()
            if value not in (None, ""):
                slots[pname] = value
        return slots

    def _parse_answer(self, biz: dict, tool: dict, pname: str, text: str, ent: Entities,
                      freeform: bool = True):
        """Interpret a direct answer to a prompt for `pname`. Returns (value, hint-if-invalid)."""
        kind = self._param_kind(tool, pname)
        stripped = text.strip().strip("\"'“”").strip()
        if kind == "ref":
            ref = self._ref_for(biz, ent)
            if not ref and freeform and re.fullmatch(r"[A-Za-z]{2,6}-[A-Za-z0-9]{4,12}", stripped):
                ref = stripped.upper()
            return ref, "Please give the reference, e.g. " + f"{biz.get('ref_prefix') or 'REF'}-AB12CD."
        if kind == "date":
            return ent.date, "Please give a date like 2027-01-15, 'today' or 'tomorrow'."
        if kind == "time":
            return ent.time or bare_time(text), "Please give a time like 10:30 or 3pm."
        if kind in {"int", "number"}:
            number = ent.quantity if ent.quantity is not None else first_number(text)
            return number, "Please reply with a number."
        if kind == "bool":
            if re.search(r"\b(yes|yeah|yep|true|sure|include)\b", text, re.I):
                return True, None
            if re.search(r"\b(no|nope|false|exclude)\b", text, re.I):
                return False, None
            return None, "Please answer yes or no."
        if kind == "name":
            return ent.name or freeform_name(text), "Please tell me the name."
        if kind == "phone":
            return ent.phone or (stripped if freeform and len(re.sub(r"\D", "", stripped)) >= 7 else None), \
                "Please give a phone number."
        if kind == "address":
            if ent.address:
                return ent.address, None
            ok = freeform and len(stripped) > 4 and (not ent.refs) and re.search(r"[A-Za-z]", stripped)
            return (stripped if ok else None), "Please give the full address."
        if kind == "provider":
            return self._match_provider(text) or (stripped if freeform else None), None
        if kind == "specialty":
            return self._match_specialty(text) or (stripped if freeform else None), None
        if kind in {"item", "query"}:
            return self._match_item(text) or (stripped if freeform else None), None
        if kind == "gift":
            return ent.gift_message or (stripped if freeform else None), None
        return (stripped or None) if freeform else None, None

    def _continue(self, sid: str, draft: Draft, text: str, ent: Entities) -> Reply:
        biz = self.registry.get(draft.business_id)
        _, tool = self.registry.find_tool(draft.tool_name)
        filled = self._fill_slots(biz, tool, text, ent, skip=set(draft.slots))
        pending = draft.pending
        if pending and pending not in filled and pending not in draft.slots:
            if pending in draft.any_of:
                if not any(k in filled for k in draft.any_of):
                    for candidate in draft.any_of:
                        kind = self._param_kind(tool, candidate)
                        value, _ = self._parse_answer(biz, tool, candidate, text, ent,
                                                      freeform=kind in {"name", "address"})
                        if value not in (None, ""):
                            filled[candidate] = value
                            break
                    else:
                        return Reply("Sorry, I didn't catch that. " + self._prompt(tool, pending), biz["id"])
            else:
                value, hint = self._parse_answer(biz, tool, pending, text, ent)
                if value in (None, ""):
                    return Reply(f"Sorry, I didn't catch that. {hint or ''} {self._prompt(tool, pending)}".strip(),
                                 biz["id"])
                filled[pending] = value
        draft.slots.update(filled)
        return self._advance(sid, draft)

    @staticmethod
    def _prompt(tool: dict, pname: str) -> str:
        spec = tool["parameters"].get(pname, {})
        return spec.get("prompt") or f"What's the {spec.get('description', pname).rstrip('.').lower()}?"

    def _advance(self, sid: str, draft: Draft) -> Reply:
        biz = self.registry.get(draft.business_id)
        _, tool = self.registry.find_tool(draft.tool_name)
        missing = [p for p in tool["required"] if draft.slots.get(p) in (None, "")]
        if not missing and draft.any_of and not any(draft.slots.get(p) not in (None, "") for p in draft.any_of):
            missing = [draft.any_of[0]]
        if missing:
            draft.pending = missing[0]
            self._drafts[sid] = draft
            return Reply(self._prompt(tool, draft.pending), biz["id"])

        self._drafts.pop(sid, None)
        args = dict(draft.slots)
        result = self.dispatcher.execute(tool["name"], args)
        call = {"name": tool["name"], "business": biz["id"], "args": args, "ok": bool(result.get("ok"))}
        field_name = result.get("field")
        if not result.get("ok") and field_name in tool["parameters"]:
            draft.slots.pop(field_name, None)
            draft.pending = field_name
            self._drafts[sid] = draft
            return Reply(f"⚠️ {result.get('error')}\n\n{self._prompt(tool, field_name)}", biz["id"], [call])
        return Reply(self._format(biz, tool, result), biz["id"], [call])

    # --------------------------------------------------------- catalog lookups
    def _list_via(self, service: str, action: str, key: str) -> list[dict]:
        biz = self.registry.by_local_service(service)
        tool = next((t for t in biz["tools"] if t.get("action") == action), None) if biz else None
        if not tool:
            return []
        return self.dispatcher.execute(tool["name"], {}).get(key, [])

    def _load_providers(self) -> list[dict]:
        return self._list_via("appointments", "list_providers", "providers")

    def _load_catalog(self) -> list[dict]:
        return self._list_via("orders", "list_catalog", "items")

    def _match_provider(self, text: str) -> str | None:
        t = text.lower()
        words = set(tokenize(text))
        for p in getattr(self, "_providers_cache", []):
            bare = p["name"].lower().replace("dr.", "").strip()
            if bare in t or any(part in words for part in bare.split()[-1:]):
                return p["name"]
        return None

    def _match_specialty(self, text: str) -> str | None:
        words = tokenize(text)
        for p in getattr(self, "_providers_cache", []):
            spec_words = [w for w in tokenize(p["specialty"]) if len(w) > 4]
            for w in words:
                target = _SPECIALTY_SYNONYMS.get(w)
                if target and target in p["specialty"].lower():
                    return p["specialty"]
                if len(w) >= 6 and any(sw.startswith(w[:6]) for sw in spec_words):
                    return p["specialty"]
        return None

    def _match_item(self, text: str) -> str | None:
        msg = stems(text)
        best, best_score = None, 0
        for item in getattr(self, "_catalog_cache", []):
            name_terms = {stem(w) for w in tokenize(item["name"]) if len(w) > 2}
            score = 2 * len(msg & name_terms) + len(msg & {stem(item["category"].lower())})
            if score > best_score:
                best, best_score = item["name"], score
        return best

    # -------------------------------------------------------------- formatting
    def _format(self, biz: dict, tool: dict, result: dict) -> str:
        if not result.get("ok"):
            return f"⚠️ {result.get('error', 'Something went wrong.')}"
        action = tool.get("action") if biz["adapter"] == "local" else None
        formatter = getattr(self, f"_fmt_{action}", None) if action else None
        return formatter(result) if formatter else self._fmt_generic(tool, result)

    @staticmethod
    def _fmt_list_providers(r: dict) -> str:
        if not r["providers"]:
            return f"I couldn't find providers for '{r.get('specialty')}'. Ask me to list all providers instead."
        lines = [f"• **{p['name']}** — {p['specialty']} ({p['available_days']})" for p in r["providers"]]
        head = f"Our {r['specialty']} providers:" if r.get("specialty") else "Here are our providers:"
        return (head + "\n" + "\n".join(lines) +
                "\n\nTo book, tell me your name, a date and a time, e.g. “Book with Dr. Chen tomorrow at 10am, "
                "my name is Jane Doe”.")

    @staticmethod
    def _appt_line(a: dict) -> str:
        return (f"• **{a['booking_ref']}** — {a['patient_name']} with {a['doctor_name']} on "
                f"{a['appointment_date']} at {a['appointment_time']} [{a['status']}]")

    def _fmt_book_appointment(self, r: dict) -> str:
        a = r["appointment"]
        lines = ["✅ Your appointment is confirmed!", f"Reference: **{a['booking_ref']}**",
                 f"Patient: {a['patient_name']}", f"Provider: {a['doctor_name']} ({a['specialty']})",
                 f"When: {a['appointment_date']} at {a['appointment_time']}"]
        if a.get("reason"):
            lines.append(f"Reason: {a['reason']}")
        return "\n".join(lines)

    def _fmt_list_appointments(self, r: dict) -> str:
        if not r["appointments"]:
            return "I couldn't find any appointments matching that."
        return f"I found {r['count']} appointment(s):\n" + "\n".join(self._appt_line(a) for a in r["appointments"])

    @staticmethod
    def _fmt_reschedule_appointment(r: dict) -> str:
        a = r["appointment"]
        return (f"🔁 Done! Appointment **{a['booking_ref']}** with {a['doctor_name']} is now on "
                f"{a['appointment_date']} at {a['appointment_time']}.")

    @staticmethod
    def _fmt_cancel_appointment(r: dict) -> str:
        a = r["appointment"]
        return f"❌ Appointment **{a['booking_ref']}** ({a['doctor_name']}, {a['appointment_date']}) has been cancelled."

    @staticmethod
    def _fmt_list_catalog(r: dict) -> str:
        if not r["items"]:
            return f"Nothing in the catalog matches '{r.get('query')}'. Ask me to show the full catalog."
        lines = [f"• **{i['name']}** — ${i['price']:.2f} ({i['category']}) — {i['description']}"
                 + ("" if i["in_stock"] else " _(out of stock)_") for i in r["items"]]
        return ("Here's our catalog:\n" + "\n".join(lines) +
                "\n\nTo order, tell me the item, quantity, delivery address, date and your name.")

    @staticmethod
    def _order_line(o: dict) -> str:
        return (f"• **{o['order_ref']}** — {o['quantity']} × {o['item_name']} (${o['total_price']:.2f}) to "
                f"{o['delivery_address']} on {o['delivery_date']} [{o['status']}]")

    @staticmethod
    def _fmt_place_order(r: dict) -> str:
        o = r["order"]
        lines = ["✅ Your order is placed!", f"Reference: **{o['order_ref']}**",
                 f"Item: {o['quantity']} × {o['item_name']}", f"Total: ${o['total_price']:.2f}",
                 f"Deliver to: {o['delivery_address']}", f"Delivery date: {o['delivery_date']}",
                 f"Customer: {o['customer_name']}"]
        if o.get("gift_message"):
            lines.append(f"Gift message: “{o['gift_message']}”")
        return "\n".join(lines)

    def _fmt_list_orders(self, r: dict) -> str:
        if not r["orders"]:
            return "I couldn't find any orders matching that."
        return f"I found {r['count']} order(s):\n" + "\n".join(self._order_line(o) for o in r["orders"])

    @staticmethod
    def _fmt_update_order(r: dict) -> str:
        o = r["order"]
        return (f"✏️ Order **{o['order_ref']}** updated: delivery on {o['delivery_date']} to {o['delivery_address']}"
                + (f", gift message “{o['gift_message']}”" if o.get("gift_message") else "") + ".")

    @staticmethod
    def _fmt_cancel_order(r: dict) -> str:
        o = r["order"]
        return f"❌ Order **{o['order_ref']}** ({o['quantity']} × {o['item_name']}) has been cancelled."

    @staticmethod
    def _fmt_generic(tool: dict, r: dict) -> str:
        lines = [f"✅ Done: {tool['description'].rstrip('.')}."]
        for key, value in r.items():
            if key == "ok":
                continue
            label = key.replace("_", " ")
            if isinstance(value, dict):
                lines += [f"• {k.replace('_', ' ')}: {v}" for k, v in value.items() if not isinstance(v, (dict, list))]
            elif isinstance(value, list):
                lines.append(f"• {label}: {len(value)} item(s)")
                lines += [f"   – {v}" for v in value[:10]]
            else:
                lines.append(f"• {label}: {value}")
        return "\n".join(lines)

    # ------------------------------------------------------------------- help
    def _help(self) -> str:
        examples = {
            "appointments": "“Show me the providers” · “Book a dermatology appointment tomorrow at 10am”",
            "orders": "“Browse the catalog” · “Order 2 Spring Tulip Medley to 12 Oak St on Friday”",
        }
        lines = ["Hi! I'm your concierge. I can help with:"]
        for b in self.registry.list():
            hint = examples.get(b.get("local_service") or "", "")
            if not hint:
                hint = " · ".join(f"“{t['description'].rstrip('.')}”" for t in b["tools"][:2])
            lines.append(f"• **{b['name']}** — {b['description']}\n   Try: {hint}")
        return "\n".join(lines)
