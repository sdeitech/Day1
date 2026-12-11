# Agent Workflow

The same workflow applies to every domain; only the vocabulary
(clinic vs. hotel vs. florist) changes. `TaskState.required_fields`
defines what must be collected before an availability check, and the
domain's booking tool is gated on explicit user confirmation.

## Example conversation — clinic

```
Agent: Hello! I can help you book a clinic appointment. What would you like to do?
You:   I want to book a clinic appointment.
Agent: Which clinic would you prefer?
You:   City Clinic.
Agent: Which doctor or specialization do you need?
You:   General physician.
Agent: What date would you prefer?
You:   2026-12-15
Agent: What time would you prefer?
You:   10:00
Agent: I found an available appointment at City Clinic with Dr. Asha Rao
       (General Physician) on 2026-12-15 at 10:00. Could I also get your
       name and contact details?
You:   Jane Doe, jane@example.com
Agent: To confirm: City Clinic, Dr. Asha Rao, 2026-12-15 at 10:00, for
       Jane Doe. Shall I book it? (yes/no)
You:   yes
Agent: Your appointment has been booked. Reference: APPT-4F2A91BC.
```

## Example conversation — hotel

```
Agent: Hello! I can help you book a hotel room and check the weather for your trip.
You:   I want to book a hotel in Goa.
Agent: Which hotel would you like, or should I search Goa for options?
You:   Seaside Resort.
Agent: What check-in and check-out dates, and which room type?
You:   2026-12-20 to 2026-12-22, Deluxe.
Agent: The forecast for Goa on 2026-12-20 looks Partly Cloudy, 24°C — a
       Deluxe room is available. Could I get your name and contact details?
You:   John Smith, john@example.com
Agent: To confirm: Seaside Resort, Deluxe room, 2026-12-20 to
       2026-12-22, for John Smith. Shall I book it? (yes/no)
You:   yes
Agent: Your room has been booked. Reference: HTL-BK-9C3E21AB.
```

## Example conversation — florist

```
Agent: Hello! I can help you order and schedule flower delivery.
You:   I'd like to send flowers in Bengaluru.
Agent: Rosewood Florist is available there. Which bouquet would you like?
You:   Elegant White Lilies.
Agent: What delivery date and time?
You:   2026-12-18, 13:00
Agent: That slot is available. Who is the recipient, their delivery
       address, and your contact details?
You:   Alex, 123 Main St, sender@example.com
Agent: To confirm: Rosewood Florist, Elegant White Lilies, delivered
       2026-12-18 at 13:00 to Alex at 123 Main St. Shall I place the
       order? (yes/no)
You:   yes
Agent: Your order has been placed. Reference: ORD-7B1F44DC.
```

## Missing-information handling

The agent only asks for fields still missing from `TaskState.slots`
(per-domain required fields — e.g. clinic/specialization/date/time, or
hotel/room type/check-in/check-out, or florist/bouquet/delivery
date/time — plus contact details before booking). Already-supplied
fields are never re-asked. If the user changes a previously given field
(e.g. a new date), the agent updates the slot and clears any stale
availability/booking outcome via `reset_booking_outcome()`.

## Unavailable-slot handling

If the domain's availability-check tool reports the requested slot is
unavailable, it also returns the provider's other open slots/room
types for that date. The agent is instructed (system prompt) to
present these as alternatives and ask the user to pick one, rather than
silently choosing or claiming success.

## Confirmation and booking

The domain's booking tool (`book_appointment`, `book_hotel`,
`place_order`) is never executed unless `TaskState.approval_status
== "approved"`. The user's explicit "yes" (recognized via a small
keyword set in `core.agent.Agent._maybe_record_approval`) is required
after a summary has been presented and availability has been confirmed.
A "no"/"cancel" response sets `confirmation_status = "rejected"` and
the booking is not executed.

## Real-time data (hotel domain)

The hotel domain's `get_weather` tool demonstrates the assignment's
"real-time data access" requirement: the agent is instructed to check
the forecast for the travel dates and surface it to the guest as
context, independent of the booking decision itself.

## Bounded execution

`core.agent.Agent.handle_message` runs at most `BOOKING_AGENT_MAX_ITERATIONS`
(default 8) model/tool round-trips per user turn, preventing an
uncontrolled agent loop, in every domain.
