import { config } from "./config.js";
import {
  getAvailableSlots,
  createBooking,
  findBookings,
  cancelBooking,
  rescheduleBooking,
} from "./store.js";

const serviceIds = config.services.map((s) => s.id);
const staffIds = config.staff.map((s) => s.id);

export const tools = [
  {
    name: "check_availability",
    description:
      "List the free appointment slots for one service on one date. Call this before offering any time to the customer. Returns the open start times and which staff member is free for each.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "Date to check, as YYYY-MM-DD." },
        service_id: { type: "string", enum: serviceIds, description: "Service the customer wants." },
        staff_id: {
          type: "string",
          enum: staffIds,
          description: "Optional. Only include if the customer asked for a specific staff member.",
        },
      },
      required: ["date", "service_id"],
    },
  },
  {
    name: "book_appointment",
    description:
      "Book a confirmed appointment. Only call this after the customer has agreed to a specific date and time that check_availability reported as free, AND you have collected all five required details: full name, email, date of birth, phone number, and the service.",
    input_schema: {
      type: "object",
      properties: {
        customer_name: {
          type: "string",
          description: "Customer's full name - first and last, spelled as they gave it.",
        },
        email: {
          type: "string",
          description: "Email address for the confirmation, e.g. priya@example.com.",
        },
        date_of_birth: {
          type: "string",
          description: "Customer's date of birth as YYYY-MM-DD. Required for the patient record.",
        },
        phone: { type: "string", description: "Contact phone number." },
        service_id: { type: "string", enum: serviceIds },
        staff_id: {
          type: "string",
          enum: staffIds,
          description: "Optional. Leave out to let the system assign whoever is free.",
        },
        date: { type: "string", description: "Appointment date, YYYY-MM-DD." },
        time: { type: "string", description: "Start time, HH:MM in 24-hour format." },
        notes: { type: "string", description: "Optional note from the customer." },
      },
      required: [
        "customer_name",
        "email",
        "date_of_birth",
        "phone",
        "service_id",
        "date",
        "time",
      ],
    },
  },
  {
    name: "find_booking",
    description:
      "Look up a customer's existing appointments by booking reference or by the phone number used to book. Use this before rescheduling or cancelling.",
    input_schema: {
      type: "object",
      properties: {
        booking_id: { type: "string", description: "Booking reference, e.g. APT-4F2A91." },
        phone: { type: "string", description: "Phone number used when booking." },
      },
    },
  },
  {
    name: "reschedule_appointment",
    description:
      "Move an existing appointment to a new date and time. The new slot must be free - check with check_availability first. If the new slot is taken, the original appointment is kept untouched.",
    input_schema: {
      type: "object",
      properties: {
        booking_id: { type: "string", description: "Booking reference of the appointment to move." },
        date: { type: "string", description: "New date, YYYY-MM-DD." },
        time: { type: "string", description: "New start time, HH:MM in 24-hour format." },
      },
      required: ["booking_id", "date", "time"],
    },
  },
  {
    name: "cancel_appointment",
    description:
      "Cancel an existing appointment. Confirm with the customer that it is the right appointment before calling this - it cannot be undone.",
    input_schema: {
      type: "object",
      properties: {
        booking_id: { type: "string", description: "Booking reference of the appointment to cancel." },
      },
      required: ["booking_id"],
    },
  },
];

const handlers = {
  check_availability: (i) =>
    getAvailableSlots({ date: i.date, serviceId: i.service_id, staffId: i.staff_id }),

  book_appointment: (i) =>
    createBooking({
      customerName: i.customer_name,
      phone: i.phone,
      email: i.email,
      dateOfBirth: i.date_of_birth,
      serviceId: i.service_id,
      staffId: i.staff_id,
      date: i.date,
      time: i.time,
      notes: i.notes,
    }),

  find_booking: (i) => {
    if (!i.booking_id && !i.phone) {
      return { error: "Need either a booking reference or the phone number used to book." };
    }
    const found = findBookings({ bookingId: i.booking_id, phone: i.phone });
    return found.length ? { bookings: found } : { bookings: [], message: "No active appointments found." };
  },

  reschedule_appointment: (i) =>
    rescheduleBooking({ bookingId: i.booking_id, date: i.date, time: i.time }),

  cancel_appointment: (i) => cancelBooking({ bookingId: i.booking_id }),
};

export async function runTool(name, input) {
  const handler = handlers[name];
  if (!handler) return { error: `Unknown tool "${name}".` };
  try {
    return await handler(input ?? {});
  } catch (err) {
    return { error: `Tool failed: ${err.message}` };
  }
}
