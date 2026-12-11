"""WhatsApp Business Cloud API (Meta) channel adapter.

Meta calls GET /whatsapp/{business}/webhook once to verify, then POSTs every
incoming message there. We check the signature, answer HTTP 200 at once, run
the agent in the background and send the reply with the Graph API.

Env vars:
  WHATSAPP_TOKEN         permanent access token (System User token)
  WHATSAPP_APP_SECRET    Meta app secret, used to verify X-Hub-Signature-256
  WHATSAPP_VERIFY_TOKEN  any string you choose; type the same into Meta's webhook setup
  WHATSAPP_API_VERSION   Graph API version, default v26.0
"""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import urllib.request
from collections import OrderedDict

log = logging.getLogger(__name__)
_seen: OrderedDict[str, None] = OrderedDict()  # Meta may deliver a message more than once


def verify_signature(body: bytes, header: str | None) -> bool:
    secret = os.environ.get("WHATSAPP_APP_SECRET")
    if not secret:
        log.warning("WHATSAPP_APP_SECRET not set; skipping signature check")
        return True
    if not header or not header.startswith("sha256="):
        return False
    expected = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header.removeprefix("sha256="))


def extract_messages(payload: dict) -> list[dict]:
    """Return [{'id', 'from', 'text', 'phone_number_id'}] for incoming messages."""
    out = []
    for entry in payload.get("entry", []):
        for change in entry.get("changes", []):
            value = change.get("value", {})
            pnid = value.get("metadata", {}).get("phone_number_id")
            for m in value.get("messages", []):
                if m.get("type") == "text":
                    text = m["text"]["body"]
                elif m.get("type") == "interactive":
                    i = m["interactive"]
                    text = (i.get("button_reply") or i.get("list_reply") or {}).get("title", "")
                elif m.get("type") == "button":
                    text = m["button"].get("text", "")
                else:
                    text = "[The customer sent a non-text message (photo, voice note or file). Ask them to type their request.]"
                out.append({"id": m.get("id"), "from": m.get("from"), "text": text, "phone_number_id": pnid})
    return out


def is_new(message_id: str | None) -> bool:
    if not message_id:
        return True
    if message_id in _seen:
        return False
    _seen[message_id] = None
    if len(_seen) > 5000:
        _seen.popitem(last=False)
    return True


def send_text(phone_number_id: str, to: str, body: str) -> None:
    version = os.environ.get("WHATSAPP_API_VERSION", "v26.0")
    req = urllib.request.Request(
        f"https://graph.facebook.com/{version}/{phone_number_id}/messages",
        data=json.dumps({"messaging_product": "whatsapp", "recipient_type": "individual",
                         "to": to, "type": "text", "text": {"body": body[:4096]}}).encode(),
        headers={"Authorization": f"Bearer {os.environ['WHATSAPP_TOKEN']}",
                 "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            r.read()
    except Exception:
        log.exception("WhatsApp send failed to %s", to)


def handle(agent, msg: dict) -> None:
    """Run in a background task: get the agent's reply and send it on WhatsApp."""
    reply = agent.chat(f"whatsapp:{msg['from']}", msg["text"])
    send_text(msg["phone_number_id"], msg["from"], reply)
