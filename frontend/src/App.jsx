import React, { useEffect, useRef, useState } from "react";
import Vapi from "@vapi-ai/web";
import { assistantConfig } from "./assistantConfig.js";

const PUBLIC_KEY = import.meta.env.VITE_VAPI_PUBLIC_KEY;
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || "http://localhost:5000";

export default function App() {
  const vapiRef = useRef(null);
  const [callState, setCallState] = useState("idle"); // idle | connecting | active | ended
  const [transcript, setTranscript] = useState([]);
  const [appointments, setAppointments] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!PUBLIC_KEY) {
      setError("Missing VITE_VAPI_PUBLIC_KEY in frontend/.env");
      return;
    }

    const vapi = new Vapi(PUBLIC_KEY);
    vapiRef.current = vapi;

    vapi.on("call-start", () => setCallState("active"));
    vapi.on("call-end", () => {
      setCallState("ended");
      refreshAppointments();
    });
    vapi.on("error", (e) => {
      console.error("Vapi error:", e);
      setError(e?.error?.message || e?.message || "Call error");
      setCallState("ended");
    });
    vapi.on("message", (msg) => {
      if (msg.type === "transcript" && msg.transcriptType === "final") {
        setTranscript((prev) => [...prev, { role: msg.role, text: msg.transcript }]);
      }
    });

    refreshAppointments();

    return () => {
      vapi.stop();
    };
  }, []);

  async function refreshAppointments() {
    try {
      const res = await fetch(`${BACKEND_URL}/api/appointments`);
      const data = await res.json();
      setAppointments(data);
    } catch (e) {
      console.error("Failed to load appointments", e);
    }
  }

  function startCall() {
    setError("");
    setTranscript([]);
    setCallState("connecting");
    vapiRef.current?.start(assistantConfig);
  }

  function endCall() {
    vapiRef.current?.stop();
  }

  return (
    <div className="page">
      <h1>📅 Voice Appointment Booking</h1>
      <p className="subtitle">Click the button and talk to the assistant to book an appointment.</p>

      {error && <div className="error">{error}</div>}

      <div className="call-controls">
        {callState !== "active" && callState !== "connecting" && (
          <button className="btn btn-primary" onClick={startCall}>
            🎙️ Start Call
          </button>
        )}
        {callState === "connecting" && <button className="btn" disabled>Connecting…</button>}
        {callState === "active" && (
          <button className="btn btn-danger" onClick={endCall}>
            ⏹ End Call
          </button>
        )}
        <span className={`status-pill status-${callState}`}>{callState}</span>
      </div>

      <div className="columns">
        <div className="panel">
          <h2>Live Transcript</h2>
          <div className="transcript">
            {transcript.length === 0 && <p className="muted">No conversation yet.</p>}
            {transcript.map((t, i) => (
              <div key={i} className={`line line-${t.role}`}>
                <strong>{t.role === "assistant" ? "Assistant" : "You"}:</strong> {t.text}
              </div>
            ))}
          </div>
        </div>

        <div className="panel">
          <h2>
            Booked Appointments{" "}
            <button className="btn-small" onClick={refreshAppointments}>
              ↻ refresh
            </button>
          </h2>
          <div className="appointments">
            {appointments.length === 0 && <p className="muted">No appointments booked yet.</p>}
            {appointments.map((a) => (
              <div key={a.id} className="appointment-card">
                <div><strong>{a.name}</strong> — {a.service}</div>
                <div>{a.date} at {a.time}</div>
                <div className="muted">{a.phone}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
