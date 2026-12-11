# Tool and API Integration

All tools are **clearly identified mock services** for demonstration
(`backend/src/booking_agent/domains/clinic.py`,
`backend/src/booking_agent/domains/hotel.py`,
`backend/src/booking_agent/domains/florist.py`). They are not presented as a
live production integration. A real provider's system could be
integrated by re-implementing the same function signatures and
registering them in the domain's `tool_specs`.

## Tools by domain

### Clinic

| Tool | Purpose | Validation |
|---|---|---|
| `search_clinics` | Find clinics by name/location | No required args; returns a list, never throws |
| `get_doctors` | List doctors at a clinic, optionally by specialization | Requires `clinic_id` |
| `check_appointment_availability` | Check a specific slot; returns alternatives if unavailable | Requires all 4 identifiers; validates date/time format and date range |
| `book_appointment` | Create a booking after confirmation | Requires clinic/doctor/date/time/patient name/contact; re-validates availability; prevents duplicates |
| `get_appointment_details` | Retrieve and verify a booking | Requires `booking_reference`; returns `not_found` rather than throwing |

### Hotel

| Tool | Purpose | Validation |
|---|---|---|
| `search_hotels` | Find hotels by city/name | No required args |
| `get_weather` | Mock real-time weather forecast for city/date | Requires `city`, `forecast_date` |
| `check_room_availability` | Check a room type for a date range; returns alternatives if unavailable | Requires all 4 identifiers; validates check-in/check-out format and ordering |
| `book_hotel` | Create a booking after confirmation | Requires hotel/dates/room type/guest name/contact; re-validates availability; prevents duplicates |
| `get_booking_details` | Retrieve and verify a booking | Requires `booking_reference` |

### Florist

| Tool | Purpose | Validation |
|---|---|---|
| `search_florists` | Find florists by city/name | No required args |
| `get_bouquets` | List bouquets for a florist, optionally by occasion | Requires `florist_id` |
| `check_delivery_slot` | Check a delivery date/time; returns alternatives if unavailable | Requires all 3 identifiers; validates date/time format |
| `place_order` | Create a delivery order after confirmation | Requires florist/bouquet/date/time/recipient/sender details; re-validates availability; prevents duplicates |
| `get_order_details` | Retrieve and verify an order | Requires `booking_reference` |

## Shared validation and error handling

`backend/src/booking_agent/registry.py::execute_tool` is the single entry
point the agent uses to call any tool in any domain:

- Rejects unknown tool names.
- Rejects calls missing required arguments (declared per `ToolDefinition`)
  before execution.
- Catches `ValidationError` (bad date/time/range, missing contact
  details) and any other exception, always returning a structured
  `{"status": "error", "error": "..."}` dict instead of raising into
  the agent loop or crashing the conversation.
- Never represents a tool call as successful unless the underlying
  service returned a success status.

Date/time/range validation itself lives once in
`backend/src/booking_agent/validation.py` and is reused by all three domains.

## Duplicate-booking prevention

Each domain's booking tool computes a dedupe key from its own
identifying fields (e.g. clinic/doctor/date/time/patient-contact for
clinic; hotel/dates/room-type/guest-contact for hotel;
florist/bouquet/date/time/address/sender-contact for florist). If a
confirmed booking already exists for that key, the tool returns the
existing `booking_reference` with `duplicate: true` instead of
creating a second booking or double-decrementing the available slot.

## Timeouts and failures

The mock services execute in-process and cannot time out; the registry
layer nonetheless wraps every call in a `try/except` so that a future
real HTTP integration's timeouts/exceptions are handled the same way —
as a structured error result, not an uncaught exception or a false
success claim.
