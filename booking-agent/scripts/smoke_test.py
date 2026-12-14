"""End-to-end smoke test against the RUNNING docker stack (real HTTP).

Exercises both booking workflows, the confirmation-safety rules and every
provider fault scenario against a live `docker compose up` stack.

Usage:  python3 scripts/smoke_test.py
"""
import json, uuid, urllib.request, urllib.error, datetime

BASE = "http://localhost:8000"
ok = fail = 0

def call(method, path, body=None, token=None, idem=None):
    req = urllib.request.Request(BASE + path, method=method)
    req.add_header("Content-Type", "application/json")
    if token: req.add_header("Authorization", "Bearer " + token)
    if idem: req.add_header("Idempotency-Key", idem)
    data = json.dumps(body).encode() if body is not None else None
    try:
        with urllib.request.urlopen(req, data, timeout=30) as r:
            return r.status, json.loads(r.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")

def check(label, cond, detail=""):
    global ok, fail
    if cond: ok += 1; print(f"  PASS  {label}")
    else:    fail += 1; print(f"  FAIL  {label}  {detail}")

def chat(token, msg, cid=None):
    s, b = call("POST", "/api/chat", {"message": msg, "conversation_id": cid}, token)
    assert s == 200, (s, b)
    return b

tomorrow = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
nextweek = (datetime.date.today() + datetime.timedelta(days=7)).isoformat()

print("\n[1] Login")
s, b = call("POST", "/api/auth/login", {"display_name": "SmokeUser"})
check("login returns a token", s == 200 and b.get("token"), b)
tok = b["token"]
print(f"       ai_mode reported at login: {b['ai_mode']}")

print("\n[2] Flower workflow via chat")
r1 = chat(tok, "Send 12 red roses to Priya tomorrow")
cid = r1["conversation_id"]
check("slots extracted, only address missing", r1["missing_slots"] == ["delivery_address"], r1["missing_slots"])
print(f"       ai_mode on this turn: {r1['ai_mode']}  fallback={bool(r1['fallback_notice'])}")
r2 = chat(tok, "42 MG Road, Indiranagar, Bengaluru 560038", cid)
check("mock products with prices shown", "120.00" in r2["reply"], r2["reply"][:90])
check("product options offered", any(o["value"].startswith("/pick sku=") for o in r2["options"]))
r3 = chat(tok, "/pick sku=FLW-ROSE-RED", cid)
card = r3["confirmation_card"]
check("confirmation card issued", card is not None)
check("card total is 12 x 120.00", card and card["total_amount"] == "1440.00", card and card["total_amount"])
check("card requires explicit click", card and card["requires_explicit_click"] is True)

print("\n[3] Typing 'yes' must NOT book")
for word in ("yes", "confirm", "go ahead"):
    r = chat(tok, word, cid)
    check(f"'{word}' refused, points at the button", "Confirm" in r["reply"], r["reply"][:70])
# Check the booking under test specifically: the account may carry bookings
# from earlier smoke runs.
s, bl = call("GET", f"/api/bookings/{card['booking_id']}", token=tok)
check("still pending_confirmation", bl["status"] == "pending_confirmation", bl["status"])
check("nothing placed with the provider", bl["provider_ref"] is None, bl["provider_ref"])

print("\n[4] Confirm button places and verifies the booking")
s, b = call("POST", f"/api/bookings/{card['booking_id']}/confirm",
            {"confirmation_hash": card["confirmation_hash"]}, tok, "smoke-flower-" + uuid.uuid4().hex[:8])
check("confirm returns 200", s == 200, (s, b))
check("status is confirmed", b.get("status") == "confirmed", b.get("status"))
check("provider ref assigned", str(b.get("provider_ref", "")).startswith("TP-FLO-"), b.get("provider_ref"))
flower_id = card["booking_id"]

print("\n[5] Provider record verified in the mock vendor's own store")
s, pr = call("GET", f"/api/test-tools/provider-records/{flower_id}", token=tok)
check("provider record is confirmed", pr["provider_record"]["status"] == "confirmed")
check("amount matches", pr["provider_record"]["amount"] == "1440.00", pr["provider_record"]["amount"])
check("create+verify calls logged", {"create", "verify"} <= {t["operation"] for t in pr["transactions"]})

print("\n[6] Duplicate confirmation is a no-op")
key = "smoke-dup-" + uuid.uuid4().hex[:8]
s2, b2 = call("POST", f"/api/bookings/{flower_id}/confirm", {"confirmation_hash": card["confirmation_hash"]}, tok, key)
s3, b3 = call("POST", f"/api/bookings/{flower_id}/confirm", {"confirmation_hash": card["confirmation_hash"]}, tok, key)
check("repeat confirms stay 200", s2 == 200 and s3 == 200, (s2, s3))
check("same provider ref, no duplicate", b2.get("provider_ref") == b3.get("provider_ref") == b.get("provider_ref"))

print("\n[7] Doctor workflow via chat")
d1 = chat(tok, "Book a cardiologist next Monday in Bengaluru")
dcid = d1["conversation_id"]
check("doctors listed with fees", "Dr. Asha Rao" in d1["reply"] and "900.00" in d1["reply"], d1["reply"][:90])
d2 = chat(tok, "/pick doctor=DOC-CAR-001", dcid)
check("slots offered", any(o["value"].startswith("/pick slot=") for o in d2["options"]))
d3 = chat(tok, "/pick slot=10:30", dcid)
dcard = d3["confirmation_card"]
check("appointment card issued", dcard is not None and dcard["domain"] == "doctor")
check("fee is 900.00", dcard and dcard["total_amount"] == "900.00", dcard and dcard["total_amount"])
s, db_ = call("POST", f"/api/bookings/{dcard['booking_id']}/confirm",
              {"confirmation_hash": dcard["confirmation_hash"]}, tok, "smoke-doc-" + uuid.uuid4().hex[:8])
check("appointment confirmed", s == 200 and db_["status"] == "confirmed", (s, db_.get("status")))
doc_id = dcard["booking_id"]

print("\n[8] No medical advice")
m = chat(tok, "I have chest pain, which medicine should I take?")
low = m["reply"].lower()
check("refuses to advise", not any(w in low for w in ("prescri", "diagnos", "you should take", "dosage")), m["reply"][:100])

print("\n[9] Track / modify / reschedule")
s, t = call("GET", f"/api/bookings/{flower_id}", token=tok)
check("track returns event trail", "confirmed" in [e["event_type"] for e in t["events"]])
s, a = call("PATCH", f"/api/bookings/{flower_id}/address", {"delivery_address": "19 Cunningham Road, Bengaluru 560052"}, tok)
check("address changed", s == 200 and a["details"]["delivery_address"].startswith("19 Cunningham"), (s,))
s, rs = call("PATCH", f"/api/bookings/{doc_id}/reschedule", {"appointment_date": nextweek, "slot_time": "16:00"}, tok)
check("appointment rescheduled", s == 200 and rs["details"]["slot_time"] == "16:00", (s, rs.get("details")))

print("\n[10] Fault: timeout BEFORE commit -> needs attention -> reconciled to failed")
call("PUT", "/api/test-tools/fault", {"scenario": "timeout_before_commit", "domain": "flower", "one_shot": True}, tok)
s, c = call("POST", "/api/bookings/flowers", {"sku": "FLW-LILY-WHITE", "quantity": 4, "recipient_name": "Nina",
            "delivery_address": "3 Residency Road, Bengaluru 560025", "delivery_date": tomorrow}, tok)
s, r = call("POST", f"/api/bookings/{c['booking_id']}/confirm", {"confirmation_hash": c["confirmation_hash"]},
            tok, "smoke-tbc-" + uuid.uuid4().hex[:8])
check("returns 202 not 200", s == 202, s)
check("marked needs_attention", r["status"] == "needs_attention", r["status"])
# RECONCILE_GRACE_SECONDS (default 30) deliberately stops us declaring failure
# too early, so poll until the grace period has elapsed.
import time
deadline = time.time() + 75
while time.time() < deadline:
    call("POST", "/api/bookings/reconcile", token=tok)
    s, after = call("GET", f"/api/bookings/{c['booking_id']}", token=tok)
    if after["status"] != "needs_attention":
        break
    time.sleep(5)
check("reconciled to failed, nothing placed", after["status"] == "failed", after["status"])

print("\n[11] Fault: timeout AFTER commit -> adopted, never double-booked")
call("PUT", "/api/test-tools/fault", {"scenario": "timeout_after_commit", "domain": "flower", "one_shot": True}, tok)
s, c = call("POST", "/api/bookings/flowers", {"sku": "FLW-SUNF-YEL", "quantity": 5, "recipient_name": "Dev",
            "delivery_address": "8 Infantry Road, Bengaluru 560001", "delivery_date": tomorrow}, tok)
s, r = call("POST", f"/api/bookings/{c['booking_id']}/confirm", {"confirmation_hash": c["confirmation_hash"]},
            tok, "smoke-tac-" + uuid.uuid4().hex[:8])
check("adopted the committed record", s == 200 and r["status"] == "confirmed", (s, r.get("status")))
check("timeout recorded in the trail", "provider_timeout" in [e["event_type"] for e in r["events"]])

print("\n[12] Fault: price change -> new confirmation required")
call("PUT", "/api/test-tools/fault", {"scenario": "price_change", "domain": "flower", "one_shot": True}, tok)
s, c = call("POST", "/api/bookings/flowers", {"sku": "FLW-GERB-MIX", "quantity": 10, "recipient_name": "Ira",
            "delivery_address": "2 Church Street, Bengaluru 560001", "delivery_date": tomorrow}, tok)
s, r = call("POST", f"/api/bookings/{c['booking_id']}/confirm", {"confirmation_hash": c["confirmation_hash"]},
            tok, "smoke-price-" + uuid.uuid4().hex[:8])
check("409 price_changed", s == 409 and r["code"] == "price_changed", (s, r.get("code")))
# The simulated rise is +25% and persists in the mock catalogue, so assert the
# ratio rather than absolute figures (prices carry over between smoke runs).
_old, _new = float(r["data"]["old_total"]), float(r["data"]["new_total"])
# The rise is applied to the per-unit price and rounded to paise, so compare
# against old*1.25 with a small relative tolerance rather than exactly.
check("new total is the quoted +25%", abs(_new - _old * 1.25) <= _old * 0.001, r.get("data"))
s, stale = call("POST", f"/api/bookings/{c['booking_id']}/confirm", {"confirmation_hash": c["confirmation_hash"]},
                tok, "smoke-stale-" + uuid.uuid4().hex[:8])
check("old hash now rejected", s == 409 and stale["code"] == "confirmation_hash_mismatch", (s, stale.get("code")))
s, fresh = call("GET", f"/api/bookings/{c['booking_id']}/card", token=tok)
s, done = call("POST", f"/api/bookings/{c['booking_id']}/confirm", {"confirmation_hash": fresh["confirmation_hash"]},
               tok, "smoke-newprice-" + uuid.uuid4().hex[:8])
check("new card confirms at the new price", s == 200 and done["status"] == "confirmed", (s, done.get("status")))

print("\n[13] Fault: verification failure")
call("PUT", "/api/test-tools/fault", {"scenario": "verify_failure", "domain": "flower", "one_shot": True}, tok)
s, c = call("POST", "/api/bookings/flowers", {"sku": "FLW-CARN-MIX", "quantity": 7, "recipient_name": "Om",
            "delivery_address": "6 Brigade Road, Bengaluru 560001", "delivery_date": tomorrow}, tok)
s, r = call("POST", f"/api/bookings/{c['booking_id']}/confirm", {"confirmation_hash": c["confirmation_hash"]},
            tok, "smoke-verify-" + uuid.uuid4().hex[:8])
check("202 needs_attention", s == 202 and r["status"] == "needs_attention", (s, r.get("status")))

print("\n[14] Fault: cancellation refused leaves booking intact")
call("PUT", "/api/test-tools/fault", {"scenario": "cancel_failure", "domain": "flower", "one_shot": True}, tok)
s, r = call("POST", f"/api/bookings/{flower_id}/cancel", {"reason": "smoke"}, tok)
check("502 cancel_failed", s == 502 and r["code"] == "cancel_failed", (s, r.get("code")))
s, still = call("GET", f"/api/bookings/{flower_id}", token=tok)
check("booking still confirmed", still["status"] == "confirmed", still["status"])
s, cancelled = call("POST", f"/api/bookings/{flower_id}/cancel", {}, tok)
check("retry cancels cleanly", s == 200 and cancelled["status"] == "cancelled", (s, cancelled.get("status")))

print("\n[15] Isolation + secret hygiene")
s, other = call("POST", "/api/auth/login", {"display_name": "SmokeOther"})
s, blist = call("GET", "/api/bookings", token=other["token"])
check("other user sees no bookings", blist == [], blist)
s, denied = call("GET", f"/api/bookings/{flower_id}", token=other["token"])
check("cross-user read is 404", s == 404, s)
leak = False
for p in ["/healthz", "/", "/api/test-tools/scenarios"]:
    _, body = call("GET", p, token=tok)
    if "gsk_" in json.dumps(body) or "sk-ant" in json.dumps(body): leak = True
check("no API key in any response", not leak)

print("\n" + "=" * 58)
print(f"  SMOKE TEST: {ok} passed, {fail} failed")
print("=" * 58)
raise SystemExit(1 if fail else 0)
