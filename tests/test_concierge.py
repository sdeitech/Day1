from pathlib import Path
from fastapi.testclient import TestClient

from app.agent import ConciergeAgent
from app.database import init_db
from app.main import app
from app import tools


def test_wellness_appointment_workflow(tmp_path: Path):
    db = tmp_path / "test.db"
    init_db(db)

    svcs = tools.list_services(db_path=db)["services"]
    assert len(svcs) >= 3

    booked = tools.book_appointment(
        customer_name="Kartik Chauhan",
        phone="9876543210",
        service="Dental Checkup",
        appt_date="2026-12-20",
        time_slot="10:00",
        db_path=db,
    )
    assert booked["ok"] is True
    ref_id = booked["ref_id"]
    assert ref_id.startswith("APT-")

    # Slot conflict check
    conflict = tools.book_appointment(
        customer_name="Another User",
        phone="9999999999",
        service="Dental Checkup",
        appt_date="2026-12-20",
        time_slot="10:00",
        db_path=db,
    )
    assert conflict["ok"] is False

    # Reschedule & Cancel
    resched = tools.reschedule_appointment(ref_id, "2026-12-21", "11:00", db_path=db)
    assert resched["ok"] is True

    cancelled = tools.cancel_appointment(ref_id, db_path=db)
    assert cancelled["ok"] is True
    assert cancelled["status"] == "cancelled"


def test_florist_order_workflow(tmp_path: Path):
    db = tmp_path / "test.db"
    init_db(db)

    order = tools.place_order(
        customer_name="Priya",
        phone="9988776655",
        item_name="Classic Red Roses",
        quantity=2,
        delivery_address="221 Baker Street",
        delivery_date="2026-12-22",
        db_path=db,
    )
    assert order["ok"] is True
    assert order["ref_id"].startswith("ORD-")
    assert order["total_price"] == 70.0

    lookup = tools.lookup_order(order["ref_id"], db_path=db)
    assert lookup["ok"] is True
    assert lookup["order"]["item_name"] == "Classic Red Roses"


def test_offline_agent_fallback(tmp_path: Path):
    db = tmp_path / "test.db"
    init_db(db)
    offline_agent = ConciergeAgent(db_path=db, force_offline=True)

    r1 = offline_agent.chat("s1", "What services does the clinic offer?")
    assert r1["engine"] == "offline"
    assert "Dental Checkup" in r1["reply"]

    r2 = offline_agent.chat("s1", "Show me the florist catalog")
    assert "Classic Red Roses" in r2["reply"]


def test_fastapi_endpoints():
    client = TestClient(app)
    assert client.get("/api/health").json()["status"] == "ok"
    dash = client.get("/api/dashboard")
    assert dash.status_code == 200
    assert len(dash.json()["services"]) >= 3
    assert len(dash.json()["catalog"]) >= 4

