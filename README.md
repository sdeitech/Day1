# Clinic Receptionist Agent (Python)

A Python-based conversational receptionist agent for **Sunrise Health Clinic** that:
- Books, reschedules, and cancels appointments for **3 doctors** (`Dr. Elena Smith`, `Dr. Arjun Patel`, `Dr. Hannah Lee`)
- Answers questions about **timings, fees, and location**
- Immediately **hands over to clinic staff** for anything **medical or urgent**

## Files
- `clinic_data.py` — Clinic details, 3 doctors' schedules/fees, and urgent/medical keyword rules.
- `appointment_store.py` — Appointment booking, rescheduling, cancellation, double-booking prevention, and JSON persistence (`appointments.json`).
- `agent.py` — `ClinicAgent` conversational handler and interactive CLI.
- `test_agent.py` — `unittest` suite covering FAQs, booking/rescheduling/cancelling, double-booking, and staff handover.

## Running
Requires Python 3.9+ (uses only the Python standard library):

```bash
python agent.py
```

Run tests:

```bash
python -m unittest test_agent.py -v
```
