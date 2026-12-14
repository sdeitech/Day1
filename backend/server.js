import "dotenv/config";
import express from "express";
import cors from "cors";
import { addAppointment, listAppointments, findConflict } from "./store.js";

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 5000;
const VAPI_SERVER_SECRET = process.env.VAPI_SERVER_SECRET;

function verifySecret(req, res, next) {
  if (!VAPI_SERVER_SECRET) return next(); // no secret configured, skip check
  if (req.header("x-vapi-secret") !== VAPI_SERVER_SECRET) {
    return res.status(401).json({ error: "Invalid webhook secret" });
  }
  next();
}

// Handles the "bookAppointment" tool call Vapi's assistant invokes mid-call.
app.post("/api/vapi/tool-calls", verifySecret, (req, res) => {
  const toolCalls = req.body?.message?.toolCalls || [];

  const results = toolCalls.map((call) => {
    const toolCallId = call.id;
    const args = call.function?.arguments || {};

    try {
      if (call.function?.name !== "bookAppointment") {
        return { toolCallId, result: "Unknown tool." };
      }

      const { name, phone, date, time, service } = args;
      if (!name || !phone || !date || !time) {
        return {
          toolCallId,
          result:
            "Missing required details. Please ask the caller for their full name, phone number, date, and time.",
        };
      }

      const conflict = findConflict(date, time);
      if (conflict) {
        return {
          toolCallId,
          result: `That slot (${date} at ${time}) is already booked. Please offer a different time.`,
        };
      }

      const appointment = addAppointment({ name, phone, date, time, service: service || "General" });

      return {
        toolCallId,
        result: `Appointment confirmed for ${appointment.name} on ${appointment.date} at ${appointment.time} for ${appointment.service}. Confirmation ID ${appointment.id}.`,
      };
    } catch (err) {
      console.error("Tool call error:", err);
      return { toolCallId, result: "Something went wrong while booking. Please try again." };
    }
  });

  res.json({ results });
});

// Simple REST API to view booked appointments (e.g. for the frontend dashboard).
app.get("/api/appointments", (_req, res) => {
  res.json(listAppointments());
});

app.get("/health", (_req, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`Backend running on http://localhost:${PORT}`);
});
