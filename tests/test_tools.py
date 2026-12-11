from datetime import date, timedelta

from agent.tools import booking, florist

TOMORROW = (date.today() + timedelta(days=1)).isoformat()


def test_booking_flow():
    out = booking.book_appointment(**dict(customer_name="Asha", phone="999", service="Haircut", date=TOMORROW, time="10:00"))
    assert "APT-0001" in out
    assert "already taken" in booking.book_appointment(**dict(customer_name="B", phone="1", service="massage", date=TOMORROW, time="10:00"))
    assert "10:00" not in booking.check_availability(**{"date": TOMORROW})
    assert "Cancelled" in booking.cancel_appointment(**{"appointment_id": "APT-0001"})
    assert "10:00" in booking.check_availability(**{"date": TOMORROW})


def test_booking_rejects_bad_input():
    assert "Unknown service" in booking.book_appointment(**dict(customer_name="A", phone="1", service="tattoo", date=TOMORROW, time="10:00"))
    assert "on the hour" in booking.book_appointment(**dict(customer_name="A", phone="1", service="haircut", date=TOMORROW, time="20:00"))
    assert "past" in booking.book_appointment(**dict(customer_name="A", phone="1", service="haircut", date="2020-01-01", time="10:00"))


def test_florist_flow():
    out = florist.place_order(**dict(customer_name="Ravi", phone="888", item="Red Roses Bouquet", quantity=2,
                                          delivery_address="12 MG Road", delivery_date=TOMORROW))
    assert "ORD-0001" in out and "2400" in out
    assert "preparing" in florist.update_order_status(**{"order_id": "ORD-0001", "status": "preparing"})
    assert "ORD-0001" in florist.list_orders(**{"status": "preparing"})
    florist.update_order_status(**{"order_id": "ORD-0001", "status": "delivered"})
    assert "can't change" in florist.update_order_status(**{"order_id": "ORD-0001", "status": "cancelled"})
    assert "not in the catalog" in florist.place_order(**dict(customer_name="R", phone="1", item="cactus", quantity=1,
                                                                    delivery_address="x", delivery_date=TOMORROW))
